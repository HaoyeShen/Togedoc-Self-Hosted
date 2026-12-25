import * as Y from "yjs";
import { getSchema } from "@tiptap/core";
import { wordExtensions } from "../src/desktop-office/word-schema.mjs";
import { prosemirrorJSONToYDoc, yDocToProsemirrorJSON } from "y-prosemirror";
import { sheetMaps, writeSheet, readSheet } from "../src/sheet-model.js";
export const schema = getSchema(wordExtensions);
export const para = (text: string) => ({
  type: "paragraph",
  ...(text ? { content: [{ type: "text", text }] } : {}),
});
export const heading = (text: string, level = 1) => ({
  type: "heading",
  attrs: { level },
  content: [{ type: "text", text }],
});
export function defaults(type: string, template = false): any {
  if (type === "board") return {objects: []};
  if (type === "python") return { source: template ? "def main():\n    print(\"你好，Togedoc！\")\n\n\nif __name__ == \"__main__\":\n    main()\n" : "" };
  if (type === "word")
    return {
      type: "doc",
      content: template
        ? [
            heading("把好想法，变成共同的作品"),
            para(
              "每一个出色的项目，都从一个值得分享的想法开始。这里是团队的协作空间，让我们一起记录、讨论、创造。",
            ),
            heading("01  项目概览", 2),
            para(
              "项目目标：打造简单、自然的协作体验，让团队专注于真正重要的事情。",
            ),
            heading("02  我们将如何开始", 2),
            {
              type: "bulletList",
              content: [
                "梳理项目目标，建立共同的方向",
                "邀请团队成员，分工并行推进",
                "记录每一步进展，让好想法持续生长",
              ].map((t) => ({ type: "listItem", content: [para(t)] })),
            },
            heading("03  下一步行动", 2),
            para("在这里写下你的想法，也欢迎伙伴们一起补充。"),
          ]
        : [para("")],
    };
  if (type === "sheet")
    return {
      cells: template
        ? {
            A1: "项目",
            B1: "负责人",
            C1: "预算",
            D1: "实际支出",
            E1: "进度",
            A2: "用户研究",
            B2: "待分配",
            C2: "5000",
            D2: "3200",
            E2: "进行中",
            A3: "产品设计",
            B3: "待分配",
            C3: "8000",
            D3: "6100",
            E3: "进行中",
            A4: "开发与测试",
            B4: "待分配",
            C4: "15000",
            D4: "7500",
            E4: "待开始",
            A5: "合计",
            C5: "=SUM(C2:C4)",
            D5: "=SUM(D2:D4)",
          }
        : {},
      rows: 40,
      columns: 12,
    };
  if (type === "slide")
    return {
      slides: [
        {
          id: "slide-1",
          title: template ? "让好的想法\n在一起生长" : "演示文稿标题",
          subtitle: template
            ? "TOGETHER, WE CREATE.\n团队项目提案 · 2026"
            : "点击编辑副标题",
          color: "#e8eee4",
          layout: "cover",
        },
        ...(template
          ? [
              {
                id: "slide-2",
                title: "每一种可能\n都值得被看见",
                subtitle: "01  我们的目标\n02  核心方案\n03  行动计划",
                color: "#f3eee5",
                layout: "content",
              },
            ]
          : []),
      ],
    };
  if (type === "mind")
    return {
      nodes: [
        {
          id: "root",
          label: template ? "一个好想法" : "中心主题",
          x: 0,
          y: 160,
          color: "#47785d",
          parent: null,
        },
        ...(template
          ? [
              {
                id: "a",
                label: "发现问题",
                x: 320,
                y: 40,
                color: "#d88a4a",
                parent: "root",
              },
              {
                id: "b",
                label: "探索可能",
                x: 320,
                y: 160,
                color: "#6986bd",
                parent: "root",
              },
              {
                id: "c",
                label: "一起行动",
                x: 320,
                y: 280,
                color: "#9870b5",
                parent: "root",
              },
              {
                id: "d",
                label: "倾听用户的声音",
                x: 620,
                y: 0,
                color: "#d88a4a",
                parent: "a",
              },
              {
                id: "e",
                label: "找到真正的需求",
                x: 620,
                y: 80,
                color: "#d88a4a",
                parent: "a",
              },
            ]
          : []),
      ],
    };
  return {};
}
export function makeDoc(type: string, content: any) {
  const doc = type === "word" ? prosemirrorJSONToYDoc(schema, content, "default") : new Y.Doc();
  const bodyKeys: Record<string, string[]> = { word: ["type","content"], slide: ["slides"], mind: ["nodes"] };
  if (Object.hasOwn(bodyKeys, type)) {
    for (const [key, value] of Object.entries(content)) {
      if (!bodyKeys[type].includes(key)) doc.getMap("harness:properties").set(key, value);
    }
  }
  if (type === "word") return doc;
  if (type === "board") {
    const objects=doc.getMap<Y.Map<any>>("board");
    for (const item of content.objects || []) {
      const map=new Y.Map<any>();
      for (const [key,value] of Object.entries(item)) {
        map.set(key,key==="text"?new Y.Text(String(value)):key==="points"?Y.Array.from(value as number[][]):value);
      }
      objects.set(item.id,map);
    }
    return doc;
  }
  if (type === "python") {
    doc.getText("source").insert(0, content.source);
    return doc;
  }
  const map = doc.getMap("content");
  if (type === "sheet") {
    writeSheet(doc, "main", content);
    (content.extraSheets || []).forEach((sheet: any, i: number) => {
      const id = sheet.id || `import-${i}`;
      doc.getArray<string>("sheet-order").push([id]);
      writeSheet(doc, id, sheet);
    });
  }
  if (type === "slide") {
    doc.getArray("order").push(content.slides.map((s: any) => s.id));
    content.slides.forEach((s: any) => {
      Object.entries(s).forEach(([k, v]) =>
        doc.getMap(`slide:${s.id}`).set(k, v),
      );
    });
  }
  if (type === "mind")
    content.nodes.forEach((n: any) => {
      doc.getMap("nodes").set(n.id, true);
      Object.entries(n).forEach(([k, v]) =>
        doc.getMap(`node:${n.id}`).set(k, v),
      );
    });
  return doc;
}
export function serialize(type: string, doc: Y.Doc): any {
  if (type === "board") return {objects:Object.values(doc.getMap("board").toJSON())};
  if (type === "python") return { source: doc.getText("source").toString() };
  if (type === "word") return { ...doc.getMap("harness:properties").toJSON(), ...yDocToProsemirrorJSON(doc, "default") };
  if (type === "sheet") {
    const extra = [...new Set(doc.getArray<string>("sheet-order").toArray())];
    return {
      ...readSheet(doc, "main"),
      ...(extra.length
        ? { extraSheets: extra.map((id) => ({ ...readSheet(doc, id), id })) }
        : {}),
    };
  }
  if (type === "slide")
    return {
      ...doc.getMap("harness:properties").toJSON(),
      slides: doc
        .getArray("order")
        .toArray()
        .map((id) => doc.getMap(`slide:${id}`).toJSON()),
    };
  if (type === "mind")
    return {
      ...doc.getMap("harness:properties").toJSON(),
      nodes: [...doc.getMap("nodes").keys()].map((id) =>
        doc.getMap(`node:${id}`).toJSON(),
      ),
    };
  return {};
}
