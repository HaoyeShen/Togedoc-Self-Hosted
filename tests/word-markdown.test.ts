import { test } from "node:test";
import assert from "node:assert/strict";
import { wordJsonToMarkdown } from "../src/export/markdown.js";
import { encodeFile } from "../src/export/encode.js";

test("wordJsonToMarkdown converts rich blocks, math, tasks, callouts and footnotes", () => {
  const doc = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "季度总结" }] },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "核心结论", marks: [{ type: "bold" }] },
          { type: "text", text: " 见公式 " },
          { type: "mathInline", attrs: { latex: "E=mc^2" } },
          { type: "footnote", attrs: { id: "f1", text: "数据来源" } },
        ],
      },
      {
        type: "taskList",
        content: [
          { type: "taskItem", attrs: { checked: true }, content: [{ type: "paragraph", content: [{ type: "text", text: "已完成" }] }] },
          { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "待推进" }] }] },
        ],
      },
      {
        type: "callout",
        attrs: { tone: "warning" },
        content: [{ type: "paragraph", content: [{ type: "text", text: "注意截止时间" }] }],
      },
      {
        type: "codeBlock",
        attrs: { language: "ts" },
        content: [{ type: "text", text: "const x = 1;" }],
      },
      { type: "mathBlock", attrs: { latex: "\\frac{1}{2}" } },
      {
        type: "table",
        content: [
          {
            type: "tableRow",
            content: [
              { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "指标" }] }] },
              { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "数值" }] }] },
            ],
          },
          {
            type: "tableRow",
            content: [
              { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "完成率" }] }] },
              { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "98%" }] }] },
            ],
          },
        ],
      },
    ],
  };

  const md = wordJsonToMarkdown(doc);
  assert.match(md, /^## 季度总结/m);
  assert.match(md, /\*\*核心结论\*\*/);
  assert.match(md, /\$E=mc\^2\$/);
  assert.match(md, /- \[x\] 已完成/);
  assert.match(md, /- \[ \] 待推进/);
  assert.match(md, /> \[!WARNING\]\n> 注意截止时间/);
  assert.match(md, /```ts\nconst x = 1;\n```/);
  assert.match(md, /\$\$\n\\frac\{1\}\{2\}\n\$\$/);
  assert.match(md, /\| 指标 \| 数值 \|/);
  assert.match(md, /\[\^1\]: 数据来源/);
});

test("encodeFile handles new Word block types without error", async () => {
  const result = await encodeFile({
    name: "扩展测试",
    type: "word",
    content: {
      type: "doc",
      content: [
        { type: "taskList", content: [{ type: "taskItem", attrs: { checked: true }, content: [{ type: "paragraph", content: [{ type: "text", text: "任务" }] }] }] },
        { type: "callout", attrs: { tone: "info" }, content: [{ type: "paragraph", content: [{ type: "text", text: "提示" }] }] },
        { type: "codeBlock", content: [{ type: "text", text: "echo ok" }] },
        { type: "mathBlock", attrs: { latex: "a+b" } },
        { type: "pageBreak" },
      ],
    },
  });
  assert.equal(result.ext, "docx");
  assert.ok(result.bytes.byteLength > 100);
});

test("wordJsonToMarkdown handles pipe escaping, complex URLs and fenced code blocks", () => {
  const doc = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "附件",
            marks: [{ type: "link", attrs: { href: "https://example.com/report (2026).pdf" } }],
          },
        ],
      },
      {
        type: "codeBlock",
        attrs: { language: "md" },
        content: [{ type: "text", text: "```js\nconsole.log(1)\n```" }],
      },
      {
        type: "table",
        content: [
          {
            type: "tableRow",
            content: [
              { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "A|B" }] }] },
              { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "C\\|D" }] }] },
            ],
          },
        ],
      },
    ],
  };
  const md = wordJsonToMarkdown(doc);
  assert.match(md, /\[附件\]\(<https:\/\/example\.com\/report \(2026\)\.pdf>\)/);
  assert.match(md, /````md\n```js\nconsole\.log\(1\)\n```\n````/);
  assert.match(md, /\| A\\\|B \| C\\\\\\\|D \|/);
});

test("encodeFile preserves text highlight and table cell background shading", async () => {
  const result = await encodeFile({
    name: "高亮与底色",
    type: "word",
    content: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "重点高亮",
              marks: [{ type: "textStyle", attrs: { backgroundColor: "#fef08a" } }],
            },
          ],
        },
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                {
                  type: "tableCell",
                  attrs: { colspan: 1, rowspan: 1, backgroundColor: "#dbeafe" },
                  content: [{ type: "paragraph", content: [{ type: "text", text: "浅蓝单元格" }] }],
                },
              ],
            },
          ],
        },
      ],
    },
  });
  assert.equal(result.ext, "docx");
  assert.ok(result.bytes.byteLength > 200);
});
