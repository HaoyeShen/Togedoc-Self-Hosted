import "katex/dist/katex.min.css";
import katex from "katex";
import { wordExtensions } from "../desktop-office/word-schema.mjs";
import EditorToolbar from "../components/EditorToolbar";
import WordProRibbon, { type WordRibbonTab } from "./WordProRibbon";
import { useEditorMenu } from "../components/ContextMenu";
import { useEffect, useMemo, useRef, useState } from "react";
import { useEditor, EditorContent, useEditorState } from "@tiptap/react";
import { Extension } from "@tiptap/core";
import { NodeSelection, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { yCursorPlugin, ySyncPluginKey } from "@tiptap/y-tiptap";
import FontColor from "../components/FontColor";
import StarterKit from "@tiptap/starter-kit";
import Collaboration from "@tiptap/extension-collaboration";
import Placeholder from "@tiptap/extension-placeholder";
import { readImage } from "../images";
import { copy } from "../api";
import { Modal } from "../components/UI";
import * as Y from "yjs";
import {
  ImagePlus,
  Table2,
  Link2,
  Bold,
  Italic,
  Underline,
  List,
  ListOrdered,
  ListTodo,
  Quote,
  Undo2,
  Redo2,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Paintbrush,
  Minus,
  Strikethrough,
  ExternalLink,
  Copy,
  Pencil,
  Unlink,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  X,
  Highlighter,
  Superscript,
  Subscript,
  RemoveFormatting,
  SeparatorHorizontal,
  BookMarked,
  Code2,
  Info,
  Sigma,
  Radical,
  Maximize2,
  Minimize2,
  Eye,
  Trash2,
  Heading1,
  Heading2,
  Heading3,
  BarChart3,
} from "lucide-react";

type SearchState = {
  query: string;
  caseSensitive: boolean;
  activeIndex: number;
};

type SlashMenuState = {
  from: number;
  to: number;
  query: string;
  top: number;
  left: number;
};

type MathEditorState = {
  mode: "inline" | "block";
  latex: string;
  pos: number | null;
};

type FootnoteEditorState = {
  id: string;
  text: string;
  pos: number | null;
};

const searchPluginKey = new PluginKey<SearchState>("wordSearchHighlight");

const FONT_FAMILIES = [
  { label: "默认字体", value: "" },
  { label: "微软雅黑", value: "Microsoft YaHei" },
  { label: "苹方", value: "PingFang SC" },
  { label: "宋体", value: "SimSun" },
  { label: "黑体", value: "SimHei" },
  { label: "楷体", value: "KaiTi" },
  { label: "Arial", value: "Arial" },
  { label: "Georgia", value: "Georgia" },
  { label: "Times New Roman", value: "Times New Roman" },
  { label: "Menlo", value: "Menlo" },
];

const HIGHLIGHT_SWATCHES = [
  { label: "荧光黄", value: "#fef08a" },
  { label: "雾蓝", value: "#c7dcff" },
  { label: "晴空蓝", value: "#bfdbfe" },
  { label: "樱花粉", value: "#fbcfe8" },
  { label: "浅丁香", value: "#e9d5ff" },
  { label: "杏桃橙", value: "#fed7aa" },
];

const CELL_BG_SWATCHES = [
  { label: "浅灰", value: "#f3f4f6" },
  { label: "浅蓝", value: "#dbeafe" },
  { label: "浅靛蓝", value: "#e0e7ff" },
  { label: "浅黄", value: "#fef3c7" },
  { label: "浅红", value: "#fee2e2" },
  { label: "浅紫", value: "#f3e8ff" },
];

const BUBBLE_COLORS = [
  { label: "默认", value: "" },
  { label: "砖红", value: "#b23445" },
  { label: "深蓝", value: "#245aa4" },
  { label: "钴蓝", value: "#2563eb" },
  { label: "琥珀", value: "#b45309" },
  { label: "紫罗兰", value: "#7845a0" },
];

const MATH_TEMPLATES = [
  { label: "分数", latex: "\\frac{a}{b}" },
  { label: "根号", latex: "\\sqrt{x^2 + y^2}" },
  { label: "求和", latex: "\\sum_{i=1}^{n} x_i" },
  { label: "积分", latex: "\\int_{0}^{\\infty} e^{-x}\\,dx" },
  { label: "矩阵", latex: "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}" },
  { label: "二次方程", latex: "x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}" },
];

const SAFE_LINK_HREF = /^(https?:\/\/|mailto:)/i;

function isSafeLinkHref(href: string): boolean {
  return SAFE_LINK_HREF.test(href.trim());
}

function renderMathPreview(latex: string, displayMode: boolean): string {
  const trimmed = latex.trim();
  if (!trimmed) return '<span class="word-math-empty">输入 LaTeX 以实时预览</span>';
  try {
    return katex.renderToString(trimmed, {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      trust: false,
    });
  } catch {
    return '<span class="word-math-empty">公式语法有误，请检查 LaTeX 表达式</span>';
  }
}

function findDocMatches(
  doc: any,
  query: string,
  caseSensitive: boolean,
): { from: number; to: number }[] {
  const result: { from: number; to: number }[] = [];
  if (!query) return result;
  const needle = caseSensitive ? query : query.toLowerCase();
  doc.descendants((node: any, pos: number) => {
    if (!node.isTextblock) return true;
    const raw = node.textBetween(0, node.content.size, "", "\ufffc");
    const haystack = caseSensitive ? raw : raw.toLowerCase();
    let index = haystack.indexOf(needle);
    while (index >= 0) {
      result.push({ from: pos + 1 + index, to: pos + 1 + index + needle.length });
      index = haystack.indexOf(needle, index + Math.max(1, needle.length));
    }
    return false;
  });
  return result;
}

const SearchHighlight = Extension.create({
  name: "wordSearchHighlight",
  addProseMirrorPlugins() {
    return [
      new Plugin<SearchState>({
        key: searchPluginKey,
        state: {
          init: () => ({ query: "", caseSensitive: false, activeIndex: -1 }),
          apply(tr, prev) {
            const meta = tr.getMeta(searchPluginKey);
            return meta ? { ...prev, ...meta } : prev;
          },
        },
        props: {
          decorations(state) {
            const pluginState = searchPluginKey.getState(state);
            if (!pluginState?.query) return DecorationSet.empty;
            const hits = findDocMatches(
              state.doc,
              pluginState.query,
              pluginState.caseSensitive,
            );
            if (!hits.length) return DecorationSet.empty;
            const decos = hits.map((hit, i) =>
              Decoration.inline(hit.from, hit.to, {
                class:
                  i === pluginState.activeIndex
                    ? "word-search-match word-search-match-active"
                    : "word-search-match",
              }),
            );
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});

let lastCopyAnnouncement = "";
const CodeBlockEnhance = Extension.create({
  name: "wordCodeBlockCopy",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          nodeViews: {
            codeBlock(node) {
              const wrapper = document.createElement("div");
              wrapper.className = "word-code-block";

              const header = document.createElement("div");
              header.className = "word-code-head";
              header.contentEditable = "false";

              const lang = document.createElement("span");
              lang.className = "word-code-lang";
              lang.textContent = node.attrs.language || "代码块";

              const copyWrap = document.createElement("span");
              copyWrap.className = "word-code-copy-wrap";

              const btn = document.createElement("button");
              btn.type = "button";
              btn.className = "word-code-copy-btn";
              btn.setAttribute("aria-label", "复制代码块");
              btn.textContent = "复制";

              const status = document.createElement("span");
              status.className = "word-code-copy-status";
              status.setAttribute("role", "status");

              let timer: number | undefined;
              let currentNode = node;

              btn.addEventListener("mousedown", (e) => e.preventDefault());
              btn.addEventListener("click", async () => {
                const text = currentNode.textContent;
                if (!text) return;
                let ok = true;
                try {
                  await copy(text);
                } catch {
                  ok = false;
                }
                if (timer) window.clearTimeout(timer);
                btn.removeAttribute("data-copied");
                btn.removeAttribute("data-failed");
                btn.setAttribute(ok ? "data-copied" : "data-failed", "");
                btn.textContent = ok ? "已复制" : "复制失败";
                let msg = ok ? "已复制代码" : "复制失败";
                if (msg === lastCopyAnnouncement) msg += "\u00A0";
                lastCopyAnnouncement = msg;
                status.textContent = msg;
                timer = window.setTimeout(() => {
                  btn.removeAttribute("data-copied");
                  btn.removeAttribute("data-failed");
                  btn.textContent = "复制";
                  status.textContent = "";
                }, 1800);
              });

              copyWrap.append(btn, status);
              header.append(lang, copyWrap);

              const pre = document.createElement("pre");
              const code = document.createElement("code");
              pre.appendChild(code);
              wrapper.append(header, pre);

              return {
                dom: wrapper,
                contentDOM: code,
                update(updatedNode) {
                  if (updatedNode.type.name !== "codeBlock") return false;
                  currentNode = updatedNode;
                  lang.textContent = updatedNode.attrs.language || "代码块";
                  return true;
                },
                destroy() {
                  if (timer) window.clearTimeout(timer);
                },
              };
            },
          },
        },
      }),
    ];
  },
});

function createCollaborationCursor(awareness: any) {
  return Extension.create({
    name: "wordCollaborationCursor",
    addProseMirrorPlugins() {
      if (!awareness) return [];
      return [
        yCursorPlugin(awareness, {
          cursorBuilder: (user: { name?: string; color?: string }) => {
            const color = user?.color || "#1f6feb";
            const cursor = document.createElement("span");
            cursor.className = "collab-cursor";
            cursor.style.borderColor = color;
            const label = document.createElement("span");
            label.className = "collab-cursor-label";
            label.style.backgroundColor = color;
            label.textContent = user?.name || "协作者";
            cursor.appendChild(label);
            return cursor;
          },
        }),
      ];
    },
  });
}

function computeWordStats(editor: any) {
  if (!editor || editor.isDestroyed) {
    return {
      charsWithSpaces: 0,
      charsNoSpaces: 0,
      words: 0,
      paragraphs: 0,
      selectedChars: 0,
      readingMinutes: 1,
    };
  }
  const text = editor.getText({ blockSeparator: "\n" }) || "";
  const charsWithSpaces = text.replace(/\n/g, "").length;
  const charsNoSpaces = text.replace(/\s+/g, "").length;
  const cjk = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g) || []).length;
  const latin = (
    text
      .replace(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g, " ")
      .match(/[A-Za-z0-9_]+/g) || []
  ).length;
  const words = cjk + latin;
  let paragraphs = 0;
  editor.state.doc.descendants((node: any) => {
    if (
      (node.type.name === "paragraph" || node.type.name === "heading") &&
      node.textContent.trim().length > 0
    ) {
      paragraphs++;
    }
    return true;
  });
  const { from, to, empty } = editor.state.selection;
  const selectedChars = empty
    ? 0
    : editor.state.doc.textBetween(from, to, "").length;
  const readingMinutes = Math.max(1, Math.ceil(words / 350));
  return {
    charsWithSpaces,
    charsNoSpaces,
    words,
    paragraphs,
    selectedChars,
    readingMinutes,
  };
}

export default function WordEditor({
  doc,
  editable,
  awareness,
}: {
  doc: Y.Doc;
  editable: boolean;
  awareness?: any;
}) {
  const imageInput = useRef<HTMLInputElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [ribbonTab, setRibbonTab] = useState<WordRibbonTab>("home");
  const [zoom, setZoom] = useState(1);
  const [formatPaint, setFormatPaint] = useState<{
    bold: boolean;
    italic: boolean;
    underline: boolean;
    strike: boolean;
    superscript: boolean;
    subscript: boolean;
    color?: string;
    backgroundColor?: string;
    fontSize?: string;
    fontFamily?: string;
  } | null>(null);
  const [error, setError] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [highlightOpen, setHighlightOpen] = useState(false);
  const [bubbleColorOpen, setBubbleColorOpen] = useState(false);
  const [cellBgOpen, setCellBgOpen] = useState(false);
  const [mathModal, setMathModal] = useState<MathEditorState | null>(null);
  const [footnoteModal, setFootnoteModal] = useState<FootnoteEditorState | null>(null);
  const [previewImage, setPreviewImage] = useState<string | null>(null);

  const [linkPopover, setLinkPopover] = useState<{
    href: string;
    top: number;
    left: number;
  } | null>(null);
  const [tableFloat, setTableFloat] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const [bubblePos, setBubblePos] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const [imageFloat, setImageFloat] = useState<{
    src: string;
    width: string;
    align: string;
    top: number;
    left: number;
  } | null>(null);
  const [calloutFloat, setCalloutFloat] = useState<{
    tone: string;
    top: number;
    left: number;
  } | null>(null);

  const [slashMenu, setSlashMenu] = useState<SlashMenuState | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const slashRef = useRef<{
    open: SlashMenuState | null;
    index: number;
    items: Array<{ id: string; run: () => void }>;
  }>({ open: null, index: 0, items: [] });

  // Focus mode toggles a root attribute so the outer editor chrome collapses smoothly.
  useEffect(() => {
    if (focusMode) {
      document.documentElement.dataset.wordFocus = "true";
    } else {
      delete document.documentElement.dataset.wordFocus;
    }
    return () => {
      delete document.documentElement.dataset.wordFocus;
    };
  }, [focusMode]);

  // Close floating popovers on outside click.
  useEffect(() => {
    if (!highlightOpen && !statsOpen && !cellBgOpen && !bubbleColorOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element;
      if (highlightOpen && !target.closest(".highlight-picker-wrap")) setHighlightOpen(false);
      if (statsOpen && !target.closest(".word-stats-wrap")) setStatsOpen(false);
      if (cellBgOpen && !target.closest(".table-bg-wrap")) setCellBgOpen(false);
      if (bubbleColorOpen && !target.closest(".bubble-color-wrap")) setBubbleColorOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [highlightOpen, statsOpen, cellBgOpen, bubbleColorOpen]);

  const extensions = useMemo(
    () => [
      ...wordExtensions.map((ext) =>
        ext.name === "starterKit"
          ? StarterKit.configure({ undoRedo: false, link: { openOnClick: false } })
          : ext.name === "tableKit"
            ? ext.configure({ table: { resizable: true } })
            : ext,
      ),
      Collaboration.configure({ document: doc }),
      Extension.create({
        name: "wordReviewLock",
        addProseMirrorPlugins() {
          const props = doc.getMap<{ locked?: boolean }>("harness:properties");
          return [new Plugin({
            filterTransaction: tr => !tr.docChanged || !props.get("review")?.locked || !!tr.getMeta(ySyncPluginKey),
          })];
        },
      }),
      Placeholder.configure({ placeholder: "在这里写下第一个想法，输入 / 插入丰富内容…" }),
      SearchHighlight,
      CodeBlockEnhance,
      ...(awareness ? [createCollaborationCursor(awareness)] : []),
    ],
    [doc, awareness],
  );

  const insertImageFile = async (
    view: any,
    file: File,
    dropCoords?: { left: number; top: number },
  ) => {
    if (!editable) return;
    try {
      const src = await readImage(file);
      if (!view || view.isDestroyed) return;
      const imageType = view.state.schema.nodes.image;
      if (!imageType) return;
      const node = imageType.create({ src });
      if (dropCoords) {
        const pos = view.posAtCoords(dropCoords)?.pos;
        if (typeof pos === "number") {
          view.dispatch(view.state.tr.insert(pos, node));
          setError("");
          return;
        }
      }
      view.dispatch(view.state.tr.replaceSelectionWith(node));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const editor = useEditor(
    {
      extensions,
      editable,
      editorProps: {
        // Tiptap drops the default tab stop when the document is locked.
        // Keep keyboard selection and the edit menu usable for readers.
        attributes: { class: "word-page", "aria-label": "文档内容", role: "textbox", "aria-multiline": "true", tabindex: "0" },
        handlePaste(view, event) {
          if (!view.editable) return false;
          const items = Array.from(event.clipboardData?.items || []);
          const imgItem = items.find((item) => item.type.startsWith("image/"));
          const imgFile =
            imgItem?.getAsFile() ||
            Array.from(event.clipboardData?.files || []).find((f) =>
              f.type.startsWith("image/"),
            );
          if (!imgFile) return false;
          event.preventDefault();
          void insertImageFile(view, imgFile);
          return true;
        },
        handleDrop(view, event, _slice, moved) {
          if (moved || !view.editable) return false;
          const imgFile = Array.from(event.dataTransfer?.files || []).find((f) =>
            f.type.startsWith("image/"),
          );
          if (!imgFile) return false;
          event.preventDefault();
          void insertImageFile(view, imgFile, {
            left: event.clientX,
            top: event.clientY,
          });
          return true;
        },
        handleClick(view, pos, event) {
          const target = event.target as HTMLElement | null;
          if (!target) return false;
          const mathEl = target.closest<HTMLElement>("[data-math-inline],[data-math-block]");
          if (mathEl) {
            const node = view.state.doc.nodeAt(pos);
            const resolvedPos =
              node && (node.type.name === "mathInline" || node.type.name === "mathBlock")
                ? pos
                : Math.max(0, pos - 1);
            const resolvedNode = view.state.doc.nodeAt(resolvedPos);
            if (
              resolvedNode &&
              (resolvedNode.type.name === "mathInline" ||
                resolvedNode.type.name === "mathBlock")
            ) {
              if (view.editable) {
                setMathModal({
                  mode: resolvedNode.type.name === "mathBlock" ? "block" : "inline",
                  latex: String(resolvedNode.attrs.latex || ""),
                  pos: resolvedPos,
                });
              }
              return true;
            }
          }
          const fnEl = target.closest<HTMLElement>("sup[data-footnote-id]");
          if (fnEl) {
            const node = view.state.doc.nodeAt(pos) || view.state.doc.nodeAt(Math.max(0, pos - 1));
            const fnPos =
              view.state.doc.nodeAt(pos)?.type.name === "footnote"
                ? pos
                : Math.max(0, pos - 1);
            if (node?.type.name === "footnote") {
              setFootnoteModal({
                id: String(node.attrs.id || ""),
                text: String(node.attrs.text || ""),
                pos: fnPos,
              });
              return true;
            }
          }
          const linkEl = target.closest<HTMLAnchorElement>("a[href]");
          if (linkEl && canvasRef.current) {
            const href = linkEl.getAttribute("href") || "";
            if (href) {
              const cRect = canvasRef.current.getBoundingClientRect();
              const aRect = linkEl.getBoundingClientRect();
              setLinkPopover({
                href,
                top: aRect.bottom - cRect.top + canvasRef.current.scrollTop + 6,
                left: Math.max(
                  12,
                  Math.min(
                    aRect.left - cRect.left + canvasRef.current.scrollLeft,
                    canvasRef.current.clientWidth - 320,
                  ),
                ),
              });
            }
          }
          return false;
        },
        handleDoubleClick(view, pos, event) {
          const target = event.target as HTMLElement | null;
          if (target?.tagName === "IMG") {
            const node = view.state.doc.nodeAt(pos) || view.state.doc.nodeAt(Math.max(0, pos - 1));
            const src = node?.attrs?.src || (target as HTMLImageElement).src;
            if (src) {
              setPreviewImage(src);
              return true;
            }
          }
          return false;
        },
        handleKeyDown(_view, event) {
          const currentSlash = slashRef.current;
          if (!currentSlash.open) return false;
          if (event.key === "Escape") {
            event.preventDefault();
            setSlashMenu(null);
            return true;
          }
          if (event.key === "ArrowDown") {
            event.preventDefault();
            if (currentSlash.items.length) {
              setSlashIndex((i) => (i + 1) % currentSlash.items.length);
            }
            return true;
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            if (currentSlash.items.length) {
              setSlashIndex(
                (i) => (i - 1 + currentSlash.items.length) % currentSlash.items.length,
              );
            }
            return true;
          }
          if (event.key === "Enter") {
            const chosen = currentSlash.items[currentSlash.index];
            if (chosen) {
              event.preventDefault();
              chosen.run();
              return true;
            }
          }
          return false;
        },
      },
    },
    [doc, awareness],
  );

  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  const state = useEditorState({
    editor,
    selector: ({ editor }) => {
      if (!editor?.schema || editor.isDestroyed) {
        return {
          fontSize: "",
          fontFamily: "",
          color: undefined,
          backgroundColor: "",
          bold: false,
          italic: false,
          underline: false,
          strike: false,
          superscript: false,
          subscript: false,
          heading: 0,
          lineSpacing: "",
          indent: "",
          taskList: false,
          codeBlock: false,
          callout: false,
          calloutTone: "info",
          table: false,
          canMerge: false,
          canSplit: false,
          linkHref: "",
          selectionFrom: 0,
          selectionTo: 0,
          selectionEmpty: true,
          selectedImage: null as { src: string; width: string; align: string } | null,
          count: 0,
        };
      }
      const textStyle = editor.getAttributes("textStyle");
      const blockAttrs = editor.isActive("heading")
        ? editor.getAttributes("heading")
        : editor.getAttributes("paragraph");
      const sel = editor.state.selection;
      const selectedImage =
        sel instanceof NodeSelection && sel.node.type.name === "image"
          ? {
              src: String(sel.node.attrs.src || ""),
              width: String(sel.node.attrs.width || "100%"),
              align: String(sel.node.attrs.align || "left"),
            }
          : null;
      return {
        fontSize: textStyle.fontSize || "",
        fontFamily: textStyle.fontFamily || "",
        color: textStyle.color,
        backgroundColor: textStyle.backgroundColor || "",
        bold: editor.isActive("bold"),
        italic: editor.isActive("italic"),
        underline: editor.isActive("underline"),
        strike: editor.isActive("strike"),
        superscript: editor.isActive("superscript"),
        subscript: editor.isActive("subscript"),
        heading: editor.getAttributes("heading").level || 0,
        lineSpacing: blockAttrs.lineSpacing ? String(blockAttrs.lineSpacing) : "",
        indent:
          blockAttrs.indent !== null && blockAttrs.indent !== undefined
            ? String(blockAttrs.indent)
            : "",
        taskList: editor.isActive("taskList"),
        codeBlock: editor.isActive("codeBlock"),
        callout: editor.isActive("callout"),
        calloutTone: editor.getAttributes("callout").tone || "info",
        table: editor.isActive("table"),
        canMerge: editor.can().mergeCells(),
        canSplit: editor.can().splitCell(),
        linkHref: editor.isActive("link") ? editor.getAttributes("link").href || "" : "",
        selectionFrom: sel.from,
        selectionTo: sel.to,
        selectionEmpty: sel.empty,
        selectedImage,
        count: editor.getText().length || 0,
      };
    },
  });

  // Slash command detection (`/` at start of line or after whitespace).
  useEffect(() => {
    if (!editor || editor.isDestroyed || !editable) {
      setSlashMenu(null);
      return;
    }
    const sel = editor.state.selection;
    if (!sel.empty || sel instanceof NodeSelection) {
      setSlashMenu(null);
      return;
    }
    const $from = sel.$from;
    if ($from.parent.type.name === "codeBlock") {
      setSlashMenu(null);
      return;
    }
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, "", "\ufffc");
    const match = /(?:^|\s)\/([^\s/]{0,20})$/.exec(textBefore);
    if (!match) {
      setSlashMenu(null);
      return;
    }
    const queryText = match[1];
    const from = sel.from - queryText.length - 1;
    const to = sel.from;
    const container = canvasRef.current;
    if (!container) return;
    try {
      const coords = editor.view.coordsAtPos(sel.from);
      const cRect = container.getBoundingClientRect();
      const top = coords.bottom - cRect.top + container.scrollTop + 6;
      const left = Math.max(
        12,
        Math.min(coords.left - cRect.left + container.scrollLeft, container.clientWidth - 260),
      );
      setSlashMenu({ from, to, query: queryText, top, left });
      setSlashIndex(0);
    } catch {
      setSlashMenu(null);
    }
  }, [editor, editable, state?.selectionFrom, state?.count]);

  const executeSlash = (action: () => void) => {
    if (!editor || !slashMenu) return;
    editor
      .chain()
      .focus()
      .deleteRange({ from: slashMenu.from, to: slashMenu.to })
      .run();
    setSlashMenu(null);
    action();
  };

  const slashCatalog = useMemo(() => {
    if (!editor) return [];
    const all = [
      {
        id: "h1",
        label: "标题 1",
        desc: "大节标题",
        keywords: "h1 heading biaoti 标题 一级",
        icon: Heading1,
        run: () => executeSlash(() => editor.chain().focus().setHeading({ level: 1 }).run()),
      },
      {
        id: "h2",
        label: "标题 2",
        desc: "中节标题",
        keywords: "h2 heading biaoti 标题 二级",
        icon: Heading2,
        run: () => executeSlash(() => editor.chain().focus().setHeading({ level: 2 }).run()),
      },
      {
        id: "h3",
        label: "标题 3",
        desc: "小节标题",
        keywords: "h3 heading biaoti 标题 三级",
        icon: Heading3,
        run: () => executeSlash(() => editor.chain().focus().setHeading({ level: 3 }).run()),
      },
      {
        id: "todo",
        label: "待办清单",
        desc: "可勾选的任务列表",
        keywords: "todo task checklist daiban 待办 任务",
        icon: ListTodo,
        run: () =>
          executeSlash(() =>
            (editor.chain().focus() as any).toggleTaskList().run(),
          ),
      },
      {
        id: "table",
        label: "表格",
        desc: "插入 3×3 数据表格",
        keywords: "table grid biaoge 表格",
        icon: Table2,
        run: () =>
          executeSlash(() =>
            editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
          ),
      },
      {
        id: "code",
        label: "代码块",
        desc: "带一键复制的多行代码",
        keywords: "code codeblock daima 代码",
        icon: Code2,
        run: () => executeSlash(() => editor.chain().focus().toggleCodeBlock().run()),
      },
      {
        id: "callout",
        label: "高亮提示框",
        desc: "醒目的信息/提示/警告区块",
        keywords: "callout alert tip note tishi 提示 提示框",
        icon: Info,
        run: () => executeSlash(() => toggleCallout("info")),
      },
      {
        id: "math-block",
        label: "块级数学公式",
        desc: "居中 LaTeX 公式块",
        keywords: "math latex formula gongshi 公式 数学",
        icon: Sigma,
        run: () =>
          executeSlash(() =>
            setMathModal({ mode: "block", latex: "E = mc^2", pos: null }),
          ),
      },
      {
        id: "math-inline",
        label: "行内数学公式",
        desc: "嵌入正文的 LaTeX 公式",
        keywords: "math inline latex formula 行内公式 公式",
        icon: Radical,
        run: () =>
          executeSlash(() =>
            setMathModal({ mode: "inline", latex: "a^2 + b^2 = c^2", pos: null }),
          ),
      },
      {
        id: "hr",
        label: "分隔线",
        desc: "水平分割段落",
        keywords: "divider hr line fengexian 分隔线 分割线",
        icon: Minus,
        run: () => executeSlash(() => editor.chain().focus().setHorizontalRule().run()),
      },
      {
        id: "pagebreak",
        label: "分页符",
        desc: "打印与分页处强制换页",
        keywords: "pagebreak page fenye 分页 分页符",
        icon: SeparatorHorizontal,
        run: () =>
          executeSlash(() =>
            editor.chain().focus().insertContent({ type: "pageBreak" }).run(),
          ),
      },
      {
        id: "image",
        label: "图片",
        desc: "从本地选择图片插入",
        keywords: "image img photo tupian 图片",
        icon: ImagePlus,
        run: () => executeSlash(() => imageInput.current?.click()),
      },
    ];
    const q = (slashMenu?.query || "").trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.desc.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q),
    );
  }, [editor, slashMenu]);

  slashRef.current = {
    open: slashMenu,
    index: Math.min(slashIndex, Math.max(0, slashCatalog.length - 1)),
    items: slashCatalog,
  };

  // BubbleMenu positioning for non-empty text selections.
  useEffect(() => {
    if (
      !editor ||
      editor.isDestroyed ||
      !editable ||
      state?.selectionEmpty ||
      state?.selectedImage ||
      editor.isActive("codeBlock")
    ) {
      setBubblePos(null);
      setBubbleColorOpen(false);
      return;
    }
    const updateBubble = () => {
      const container = canvasRef.current;
      if (!container || editor.isDestroyed) return;
      try {
        const { from, to } = editor.state.selection;
        const start = editor.view.coordsAtPos(from);
        const end = editor.view.coordsAtPos(to);
        const cRect = container.getBoundingClientRect();
        const midX = (start.left + end.right) / 2;
        const top = Math.max(8, Math.min(start.top, end.top) - cRect.top + container.scrollTop - 48);
        const left = Math.max(
          12,
          Math.min(midX - cRect.left + container.scrollLeft - 150, container.clientWidth - 340),
        );
        setBubblePos({ top, left });
      } catch {
        setBubblePos(null);
      }
    };
    updateBubble();
    const container = canvasRef.current;
    container?.addEventListener("scroll", updateBubble, { passive: true });
    window.addEventListener("resize", updateBubble);
    return () => {
      container?.removeEventListener("scroll", updateBubble);
      window.removeEventListener("resize", updateBubble);
    };
  }, [
    editor,
    editable,
    state?.selectionEmpty,
    state?.selectionFrom,
    state?.selectionTo,
    state?.selectedImage,
  ]);

  // Selected image floating controls.
  useEffect(() => {
    if (!editor || editor.isDestroyed || !state?.selectedImage) {
      setImageFloat(null);
      return;
    }
    const updateImg = () => {
      const container = canvasRef.current;
      if (!container || editor.isDestroyed) return;
      try {
        const dom = editor.view.nodeDOM(editor.state.selection.from);
        if (!(dom instanceof HTMLElement)) {
          setImageFloat(null);
          return;
        }
        const cRect = container.getBoundingClientRect();
        const iRect = dom.getBoundingClientRect();
        const top = Math.max(8, iRect.top - cRect.top + container.scrollTop - 42);
        const left = Math.max(
          12,
          Math.min(iRect.left - cRect.left + container.scrollLeft, container.clientWidth - 360),
        );
        setImageFloat({ ...state.selectedImage!, top, left });
      } catch {
        setImageFloat(null);
      }
    };
    updateImg();
    const container = canvasRef.current;
    container?.addEventListener("scroll", updateImg, { passive: true });
    window.addEventListener("resize", updateImg);
    return () => {
      container?.removeEventListener("scroll", updateImg);
      window.removeEventListener("resize", updateImg);
    };
  }, [editor, state?.selectedImage, state?.selectionFrom]);

  // Callout tone switcher floating pill.
  useEffect(() => {
    if (!editor || editor.isDestroyed || !editable || !state?.callout) {
      setCalloutFloat(null);
      return;
    }
    const updateCallout = () => {
      const container = canvasRef.current;
      if (!container || editor.isDestroyed) return;
      try {
        const domAt = editor.view.domAtPos(editor.state.selection.from);
        const node = domAt.node instanceof Element ? domAt.node : domAt.node.parentElement;
        const calloutEl = node?.closest<HTMLElement>("[data-callout]");
        if (!calloutEl) {
          setCalloutFloat(null);
          return;
        }
        const cRect = container.getBoundingClientRect();
        const elRect = calloutEl.getBoundingClientRect();
        const top = Math.max(8, elRect.top - cRect.top + container.scrollTop - 36);
        const left = Math.max(
          12,
          Math.min(elRect.left - cRect.left + container.scrollLeft, container.clientWidth - 260),
        );
        setCalloutFloat({ tone: state.calloutTone, top, left });
      } catch {
        setCalloutFloat(null);
      }
    };
    updateCallout();
    const container = canvasRef.current;
    container?.addEventListener("scroll", updateCallout, { passive: true });
    window.addEventListener("resize", updateCallout);
    return () => {
      container?.removeEventListener("scroll", updateCallout);
      window.removeEventListener("resize", updateCallout);
    };
  }, [editor, editable, state?.callout, state?.calloutTone, state?.selectionFrom]);

  // Floating table toolbar anchored to the active table without causing layout shift.
  useEffect(() => {
    if (!editor || editor.isDestroyed || !state?.table) {
      setTableFloat(null);
      setCellBgOpen(false);
      return;
    }
    const updatePosition = () => {
      const container = canvasRef.current;
      if (!container || editor.isDestroyed) return;
      try {
        const domAt = editor.view.domAtPos(editor.state.selection.from);
        const node = domAt.node instanceof Element ? domAt.node : domAt.node.parentElement;
        const tableEl = node?.closest("table");
        if (!tableEl) {
          setTableFloat(null);
          return;
        }
        const cRect = container.getBoundingClientRect();
        const tRect = tableEl.getBoundingClientRect();
        const top = Math.max(8, tRect.top - cRect.top + container.scrollTop - 44);
        const left = Math.max(
          12,
          Math.min(
            tRect.left - cRect.left + container.scrollLeft,
            Math.max(12, container.clientWidth - 620),
          ),
        );
        setTableFloat({ top, left });
      } catch {
        setTableFloat(null);
      }
    };
    updatePosition();
    const container = canvasRef.current;
    container?.addEventListener("scroll", updatePosition, { passive: true });
    window.addEventListener("resize", updatePosition);
    return () => {
      container?.removeEventListener("scroll", updatePosition);
      window.removeEventListener("resize", updatePosition);
    };
  }, [editor, state?.table, state?.selectionFrom]);

  // Lightweight popover when clicking or placing cursor inside a link.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (!state?.linkHref) {
      setLinkPopover(null);
      return;
    }
    const updateLinkPopover = () => {
      const container = canvasRef.current;
      if (!container || editor.isDestroyed) return;
      try {
        const domAt = editor.view.domAtPos(editor.state.selection.from);
        const directEl =
          domAt.node instanceof Element ? domAt.node : domAt.node.parentElement;
        let anchor = directEl?.closest("a") || null;
        if (!anchor && domAt.node instanceof Element) {
          const candidates = [
            domAt.node.childNodes[domAt.offset],
            domAt.node.childNodes[domAt.offset - 1],
          ];
          for (const c of candidates) {
            if (c instanceof Element) {
              anchor = c.matches("a") ? c : c.querySelector("a");
              if (anchor) break;
            }
          }
        }
        const cRect = container.getBoundingClientRect();
        if (anchor) {
          const aRect = anchor.getBoundingClientRect();
          const top = aRect.bottom - cRect.top + container.scrollTop + 6;
          const left = Math.max(
            12,
            Math.min(
              aRect.left - cRect.left + container.scrollLeft,
              container.clientWidth - 320,
            ),
          );
          setLinkPopover({ href: state.linkHref, top, left });
        } else {
          const coords = editor.view.coordsAtPos(editor.state.selection.from);
          const top = coords.bottom - cRect.top + container.scrollTop + 6;
          const left = Math.max(
            12,
            Math.min(
              coords.left - cRect.left + container.scrollLeft,
              container.clientWidth - 320,
            ),
          );
          setLinkPopover({ href: state.linkHref, top, left });
        }
      } catch {
        setLinkPopover(null);
      }
    };
    updateLinkPopover();
    const container = canvasRef.current;
    container?.addEventListener("scroll", updateLinkPopover, { passive: true });
    window.addEventListener("resize", updateLinkPopover);
    return () => {
      container?.removeEventListener("scroll", updateLinkPopover);
      window.removeEventListener("resize", updateLinkPopover);
    };
  }, [editor, state?.linkHref, state?.selectionFrom]);

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [activeMatch, setActiveMatch] = useState(-1);
  const [message, setMessage] = useState("");

  function matches() {
    if (!editor || !query) return [];
    return findDocMatches(editor.state.doc, query, caseSensitive);
  }

  function syncSearchHighlight(q: string, cs: boolean, idx: number) {
    if (!editor || editor.isDestroyed) return;
    const tr = editor.state.tr.setMeta(searchPluginKey, {
      query: q,
      caseSensitive: cs,
      activeIndex: idx,
    });
    editor.view.dispatch(tr);
  }

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (!searchOpen || !query) {
      const current = searchPluginKey.getState(editor.state);
      if (current?.query || current?.activeIndex !== -1) {
        syncSearchHighlight("", caseSensitive, -1);
      }
      setActiveMatch((prev) => (prev === -1 ? prev : -1));
      if (!query) setMessage((prev) => (prev === "" ? prev : ""));
      return;
    }
    const hits = findDocMatches(editor.state.doc, query, caseSensitive);
    const nextIdx = hits.length ? Math.min(Math.max(activeMatch, 0), hits.length - 1) : -1;
    syncSearchHighlight(query, caseSensitive, nextIdx);
    setMessage(hits.length ? `${nextIdx + 1} / ${hits.length}` : "0 处匹配");
  }, [editor, searchOpen, query, caseSensitive, state?.count]);

  function jumpMatch(direction: 1 | -1) {
    if (!editor || !query) return;
    const hits = matches();
    if (!hits.length) {
      setActiveMatch(-1);
      syncSearchHighlight(query, caseSensitive, -1);
      setMessage("0 处匹配");
      return;
    }
    let idx: number;
    if (direction === 1) {
      idx = hits.findIndex((h) => h.from >= editor.state.selection.to);
      if (idx === -1) idx = 0;
    } else {
      idx = -1;
      for (let i = hits.length - 1; i >= 0; i--) {
        if (hits[i].to <= editor.state.selection.from) {
          idx = i;
          break;
        }
      }
      if (idx === -1) idx = hits.length - 1;
    }
    const hit = hits[idx];
    setActiveMatch(idx);
    syncSearchHighlight(query, caseSensitive, idx);
    editor.chain().focus().setTextSelection(hit).scrollIntoView().run();
    setMessage(`${idx + 1} / ${hits.length}`);
  }

  function replaceCurrent() {
    if (!editor || !editable || !query) return;
    const hits = matches();
    if (!hits.length) {
      setMessage("0 处匹配");
      return;
    }
    const { from, to } = editor.state.selection;
    let idx = hits.findIndex((h) => h.from === from && h.to === to);
    if (idx === -1) {
      idx = activeMatch >= 0 && activeMatch < hits.length ? activeMatch : 0;
    }
    const target = hits[idx];
    const tr = editor.state.tr.insertText(replacement, target.from, target.to);
    editor.view.dispatch(tr);
    const remaining = findDocMatches(editor.state.doc, query, caseSensitive);
    if (!remaining.length) {
      setActiveMatch(-1);
      syncSearchHighlight(query, caseSensitive, -1);
      setMessage("已替换，无更多匹配");
      return;
    }
    const nextIdx = idx % remaining.length;
    setActiveMatch(nextIdx);
    syncSearchHighlight(query, caseSensitive, nextIdx);
    editor.chain().focus().setTextSelection(remaining[nextIdx]).scrollIntoView().run();
    setMessage(`${nextIdx + 1} / ${remaining.length}`);
  }

  function replaceAll() {
    if (!editor || !editable) return;
    const hits = matches();
    const tr = editor.state.tr;
    for (const hit of [...hits].reverse()) tr.insertText(replacement, hit.from, hit.to);
    if (hits.length) editor.view.dispatch(tr);
    setActiveMatch(-1);
    syncSearchHighlight(query, caseSensitive, -1);
    setMessage(`已替换 ${hits.length} 处`);
  }

  function openSearch() {
    if (searchOpen) {
      searchInputRef.current?.focus();
    } else {
      setSearchOpen(true);
    }
  }

  function closeSearch() {
    setSearchOpen(false);
    setActiveMatch(-1);
    syncSearchHighlight("", caseSensitive, -1);
    editor?.commands.focus();
  }

  function toggleCallout(tone = "info") {
    if (!editor || !editable) return;
    if (editor.isActive("callout")) {
      editor.chain().focus().lift("callout").run();
      return;
    }
    const calloutType = editor.state.schema.nodes.callout;
    const paragraphType = editor.state.schema.nodes.paragraph;
    if (!calloutType || !paragraphType) return;
    if (editor.chain().focus().wrapIn("callout", { tone }).run()) return;
    // Fallback (e.g. cursor inside the first paragraph of a taskItem / listItem):
    // insert a callout block right after the enclosing top-level block and place the cursor inside it.
    const { state } = editor;
    const { $from } = state.selection;
    const insertPos = $from.depth >= 1 ? $from.after(1) : state.doc.content.size;
    const calloutNode = calloutType.create({ tone }, paragraphType.create());
    const tr = state.tr.insert(insertPos, calloutNode);
    tr.setSelection(TextSelection.create(tr.doc, insertPos + 2));
    tr.scrollIntoView();
    editor.view.dispatch(tr);
    editor.view.focus();
  }

  const [pasteText, setPasteText] = useState<string | null>(null);

  async function clipboardSelection(cut: boolean) {
    if (!editor || (cut && !editable)) return;
    editor.commands.focus();
    const { from, to, empty } = editor.state.selection;
    if (empty) return;
    const text = editor.state.doc.textBetween(from, to, "\n");
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        if (cut) editor.chain().focus().deleteSelection().run();
        setError("");
        return;
      } catch {
        /* Fall back to execCommand below when permission is denied. */
      }
    }
    if (!document.execCommand(cut ? "cut" : "copy")) {
      setError("请用系统快捷键复制或剪切所选文字");
    }
  }

  async function pasteFromClipboard() {
    if (!editor || !editable) return;
    if (navigator.clipboard?.readText) {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          editor.commands.focus();
          editor.view.pasteText(text);
          setError("");
          return;
        }
      } catch {
        /* Permission denied or unavailable; degrade to paste modal. */
      }
    }
    setPasteText("");
  }

  function updateParagraphAttr(attr: "lineSpacing" | "indent", raw: string) {
    if (!editor || !editable) return;
    const value = raw === "" ? null : Number(raw);
    const targetType = editor.isActive("heading") ? "heading" : "paragraph";
    editor.chain().focus().updateAttributes(targetType, { [attr]: value }).run();
  }

  function clearFormatting() {
    if (!editor || !editable) return;
    editor
      .chain()
      .focus()
      .unsetAllMarks()
      .clearNodes()
      .updateAttributes("paragraph", { lineSpacing: null, indent: null })
      .run();
  }

  function applyMath() {
    if (!editor || !editable || !mathModal) return;
    const latex = mathModal.latex.trim();
    if (!latex) return;
    const nodeType = mathModal.mode === "block" ? "mathBlock" : "mathInline";
    if (mathModal.pos !== null) {
      const existing = editor.state.doc.nodeAt(mathModal.pos);
      if (existing) {
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(mathModal.pos, undefined, {
            ...existing.attrs,
            latex,
          }),
        );
      }
    } else {
      editor
        .chain()
        .focus()
        .insertContent({ type: nodeType, attrs: { latex } })
        .run();
    }
    setMathModal(null);
  }

  function applyFootnote() {
    if (!editor || !editable || !footnoteModal) return;
    const text = footnoteModal.text.trim();
    if (!text) return;
    if (footnoteModal.pos !== null) {
      const existing = editor.state.doc.nodeAt(footnoteModal.pos);
      if (existing) {
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(footnoteModal.pos, undefined, {
            ...existing.attrs,
            text,
          }),
        );
      }
    } else {
      const fnId = footnoteModal.id || "fn-" + Math.random().toString(36).slice(2, 8);
      editor
        .chain()
        .focus()
        .insertContent({ type: "footnote", attrs: { id: fnId, text } })
        .run();
    }
    setFootnoteModal(null);
  }

  const context = useEditorMenu(
    () => [
      {
        label: "复制",
        disabled: editor?.state.selection.empty ?? true,
        run: () => void clipboardSelection(false),
      },
      {
        label: "剪切",
        disabled: !editable || (editor?.state.selection.empty ?? true),
        run: () => void clipboardSelection(true),
      },
      {
        label: "粘贴",
        disabled: !editable,
        run: () => void pasteFromClipboard(),
      },
      {
        label: "查找与替换",
        run: openSearch,
      },
      {
        label: "插入今天日期",
        disabled: !editable,
        run: () => {
          editor
            ?.chain()
            .focus()
            .insertContent(new Date().toLocaleDateString("zh-CN"))
            .run();
        },
      },
      {
        label: "插入分隔线",
        disabled: !editable,
        run: () => {
          editor?.chain().focus().setHorizontalRule().run();
        },
      },
      {
        label: "清除格式",
        disabled: !editable,
        run: clearFormatting,
      },
      {
        label: "全选正文",
        run: () => {
          editor?.chain().focus().selectAll().run();
        },
      },
    ],
    (p) => {
      if (!editor || !p.anchor.closest(".word-page")) return;
      const hit = editor.view.posAtCoords({ left: p.x, top: p.y });
      const sel = editor.state.selection;
      if (hit && (sel.empty || hit.pos < sel.from || hit.pos > sel.to))
        editor.commands.setTextSelection(hit.pos);
    },
  );

  if (!editor) return null;

  const stats = statsOpen ? computeWordStats(editor) : null;

  const buttons = [
    {
      icon: Bold,
      title: "加粗",
      active: state?.bold,
      run: () => editor.chain().focus().toggleBold().run(),
    },
    {
      icon: Italic,
      title: "斜体",
      active: state?.italic,
      run: () => editor.chain().focus().toggleItalic().run(),
    },
    {
      icon: Underline,
      title: "下划线",
      active: state?.underline,
      run: () => editor.chain().focus().toggleUnderline().run(),
    },
    {
      icon: Strikethrough,
      title: "删除线",
      active: state?.strike,
      run: () => editor.chain().focus().toggleStrike().run(),
    },
    {
      icon: Superscript,
      title: "上标",
      active: state?.superscript,
      run: () => editor.chain().focus().toggleMark("superscript").run(),
    },
    {
      icon: Subscript,
      title: "下标",
      active: state?.subscript,
      run: () => editor.chain().focus().toggleMark("subscript").run(),
    },
    {
      icon: RemoveFormatting,
      title: "清除格式",
      run: clearFormatting,
    },
    {
      icon: AlignLeft,
      title: "左对齐",
      run: () => editor.chain().focus().setTextAlign("left").run(),
    },
    {
      icon: AlignCenter,
      title: "居中",
      run: () => editor.chain().focus().setTextAlign("center").run(),
    },
    {
      icon: AlignRight,
      title: "右对齐",
      run: () => editor.chain().focus().setTextAlign("right").run(),
    },
    {
      icon: AlignJustify,
      title: "两端对齐",
      run: () => editor.chain().focus().setTextAlign("justify").run(),
    },
    {
      icon: List,
      title: "项目列表",
      run: () => editor.chain().focus().toggleBulletList().run(),
    },
    {
      icon: ListOrdered,
      title: "编号列表",
      run: () => editor.chain().focus().toggleOrderedList().run(),
    },
    {
      icon: ListTodo,
      title: "待办清单",
      active: state?.taskList,
      run: () => (editor.chain().focus() as any).toggleTaskList().run(),
    },
    {
      icon: Quote,
      title: "引用",
      run: () => editor.chain().focus().toggleBlockquote().run(),
    },
    {
      icon: Code2,
      title: "代码块",
      active: state?.codeBlock,
      run: () => editor.chain().focus().toggleCodeBlock().run(),
    },
    {
      icon: Info,
      title: "高亮提示框",
      active: state?.callout,
      run: () => toggleCallout("info"),
    },
    {
      icon: Sigma,
      title: "数学公式",
      run: () => setMathModal({ mode: "inline", latex: "E = mc^2", pos: null }),
    },
    {
      icon: ImagePlus,
      title: "插入图片",
      run: () => imageInput.current?.click(),
    },
    {
      icon: Table2,
      title: "插入表格",
      run: () =>
        editor
          .chain()
          .focus()
          .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
          .run(),
    },
    {
      icon: Link2,
      title: "插入链接",
      active: !!state?.linkHref,
      run: () => setLink(editor.getAttributes("link").href || ""),
    },
    {
      icon: Minus,
      title: "分隔线",
      run: () => editor.chain().focus().setHorizontalRule().run(),
    },
    {
      icon: SeparatorHorizontal,
      title: "插入分页符",
      run: () => editor.chain().focus().insertContent({ type: "pageBreak" }).run(),
    },
    {
      icon: BookMarked,
      title: "插入脚注",
      run: () => setFootnoteModal({ id: "", text: "", pos: null }),
    },
  ];

  const STEP_SIZES = [9, 10.5, 12, 14, 16, 18, 20, 24, 28, 36, 48];
  function stepFontSize(delta: number) {
    if (!editable) return;
    const cur = parseFloat(state?.fontSize || "12") || 12;
    let idx = STEP_SIZES.findIndex((n) => n >= cur);
    if (idx === -1) idx = STEP_SIZES.length - 1;
    const next = STEP_SIZES[Math.max(0, Math.min(STEP_SIZES.length - 1, idx + delta))];
    editor.chain().focus().setFontSize(`${next}pt`).run();
  }
  function toggleFormatPainter() {
    if (!editable) return;
    if (formatPaint) {
      setFormatPaint(null);
      return;
    }
    const ts = editor.getAttributes("textStyle");
    setFormatPaint({
      bold: editor.isActive("bold"),
      italic: editor.isActive("italic"),
      underline: editor.isActive("underline"),
      strike: editor.isActive("strike"),
      superscript: editor.isActive("superscript"),
      subscript: editor.isActive("subscript"),
      color: ts.color || undefined,
      backgroundColor: ts.backgroundColor || undefined,
      fontSize: ts.fontSize || undefined,
      fontFamily: ts.fontFamily || undefined,
    });
  }
  function applyFormatPainterIfReady() {
    if (!formatPaint || !editable || editor.state.selection.empty) return;
    const saved = formatPaint;
    setFormatPaint(null);
    let chain = editor.chain().focus().unsetAllMarks();
    if (saved.bold) chain = chain.setBold();
    if (saved.italic) chain = chain.setItalic();
    if (saved.underline) chain = chain.setUnderline();
    if (saved.strike) chain = chain.setStrike();
    if (saved.superscript) chain = chain.setMark("superscript");
    if (saved.subscript) chain = chain.setMark("subscript");
    if (saved.color) chain = chain.setColor(saved.color);
    if (saved.backgroundColor) chain = chain.setBackgroundColor(saved.backgroundColor);
    if (saved.fontSize) chain = chain.setFontSize(saved.fontSize);
    if (saved.fontFamily) chain = chain.setFontFamily(saved.fontFamily);
    chain.run();
  }

  return (
    <div
      ref={hostRef}
      className={`word-editor desktop-office ${focusMode ? "focus-mode" : ""} ${formatPaint ? "word-format-painter-active" : ""}`}
      {...context.handlers}
      onMouseUp={() => applyFormatPainterIfReady()}
      onKeyDownCapture={(e) => {
        if (
          (e.ctrlKey || e.metaKey) &&
          !e.altKey &&
          !e.shiftKey &&
          !e.nativeEvent.isComposing &&
          e.key.toLowerCase() === "f"
        ) {
          e.preventDefault();
          openSearch();
        } else if (e.key === "Escape") {
          if (slashMenu) {
            e.preventDefault();
            setSlashMenu(null);
          } else if (searchOpen) {
            e.preventDefault();
            closeSearch();
          } else if (
            focusMode &&
            !document.querySelector('[role="dialog"]') &&
            !mathModal &&
            !footnoteModal &&
            !previewImage
          ) {
            setFocusMode(false);
          }
        }
      }}
    >
      {context.menu}
      {focusMode && (
        <div className="focus-exit-pill">
          <span>专注写作模式</span>
          <button
            type="button"
            aria-label="退出专注写作"
            onClick={() => setFocusMode(false)}
          >
            <Minimize2 size={14} aria-hidden="true" />
            退出专注
          </button>
        </div>
      )}
      {!focusMode && (
        <WordProRibbon
          editor={editor}
          doc={doc}
          editable={editable}
          activeTab={ribbonTab}
          onTabChange={setRibbonTab}
          hostRef={hostRef}
          canvasRef={canvasRef}
          outlineOpen={outlineOpen}
          onToggleOutline={() => setOutlineOpen((v) => !v)}
          onEditFootnote={() => setFootnoteModal({ id: "", text: "", pos: null })}
        />
      )}
      <div hidden={ribbonTab !== "home"} className="word-home-toolbar-wrap">
      <EditorToolbar>
        <button
          type="button"
          aria-expanded={outlineOpen}
          className={outlineOpen ? "active" : ""}
          onClick={() => setOutlineOpen(!outlineOpen)}
        >
          文档大纲
        </button>
        <button
          type="button"
          aria-pressed={searchOpen}
          className={searchOpen ? "active" : ""}
          onClick={() => {
            if (searchOpen) closeSearch();
            else openSearch();
          }}
        >
          查找与替换
        </button>
        <button
          type="button"
          title="撤销"
          aria-label="撤销"
          disabled={!editable}
          onClick={() => editor.chain().focus().undo().run()}
        >
          <Undo2 size={17} />
        </button>
        <button
          type="button"
          title="重做"
          aria-label="重做"
          disabled={!editable}
          onClick={() => editor.chain().focus().redo().run()}
        >
          <Redo2 size={17} />
        </button>
        <button
          type="button"
          title="格式刷（复制当前样式并刷选目标文字）"
          aria-label="格式刷"
          aria-pressed={!!formatPaint}
          className={formatPaint ? "active" : ""}
          disabled={!editable}
          onClick={toggleFormatPainter}
        >
          <Paintbrush size={16} />
        </button>
        <i />
        <select
          aria-label="段落样式"
          disabled={!editable}
          value={state?.heading}
          onChange={(e) =>
            Number(e.target.value)
              ? editor
                  .chain()
                  .focus()
                  .toggleHeading({
                    level: Number(e.target.value) as 1 | 2 | 3 | 4 | 5 | 6,
                  })
                  .run()
              : editor.chain().focus().setParagraph().run()
          }
        >
          <option value={0}>正文</option>
          <option value={1}>标题 1</option>
          <option value={2}>标题 2</option>
          {[3, 4, 5, 6].map((level) => (
            <option key={level} value={level}>
              {"标题 " + level}
            </option>
          ))}
        </select>
        <select
          aria-label="字体"
          disabled={!editable}
          value={state?.fontFamily || ""}
          onChange={(e) => {
            const chain = editor.chain().focus();
            if (e.target.value) chain.setFontFamily(e.target.value).run();
            else chain.unsetFontFamily().run();
          }}
        >
          {FONT_FAMILIES.map((font) => (
            <option key={font.label} value={font.value}>
              {font.label}
            </option>
          ))}
        </select>
        <select
          aria-label="字号"
          value={state?.fontSize || ""}
          disabled={!editable}
          onChange={(e) => {
            const chain = editor.chain().focus();
            if (e.target.value) chain.setFontSize(e.target.value).run();
            else chain.unsetFontSize().run();
          }}
        >
          <option value="">默认字号</option>
          {Array.from(
            new Set(
              [
                "9pt",
                "10.5pt",
                "12pt",
                "14pt",
                "16pt",
                "18pt",
                "20pt",
                "24pt",
                "28pt",
                "36pt",
                "48pt",
                state?.fontSize,
              ].filter(Boolean),
            ),
          ).map((size) => (
            <option value={size} key={size}>
              {size}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="office-step-btn"
          title="减小字号"
          aria-label="减小字号"
          disabled={!editable}
          onClick={() => stepFontSize(-1)}
        >
          A-
        </button>
        <button
          type="button"
          className="office-step-btn"
          title="增大字号"
          aria-label="增大字号"
          disabled={!editable}
          onClick={() => stepFontSize(1)}
        >
          A+
        </button>
        <FontColor
          value={state?.color}
          fallback="#0f172a"
          disabled={!editable}
          onChange={(color) => {
            const chain = editor.chain().focus();
            if (color) chain.setColor(color).run();
            else chain.unsetColor().run();
          }}
        />
        <span className="highlight-picker-wrap">
          <button
            type="button"
            title="文字高亮"
            aria-label="文字高亮"
            aria-expanded={highlightOpen}
            disabled={!editable}
            className={state?.backgroundColor ? "active" : ""}
            onClick={() => setHighlightOpen((v) => !v)}
          >
            <Highlighter size={17} />
          </button>
          {highlightOpen && (
            <div className="highlight-popover" role="group" aria-label="选择高亮颜色">
              {HIGHLIGHT_SWATCHES.map((sw) => (
                <button
                  key={sw.value}
                  type="button"
                  className={`swatch-btn ${state?.backgroundColor === sw.value ? "selected" : ""}`}
                  style={{ backgroundColor: sw.value }}
                  aria-label={sw.label}
                  title={sw.label}
                  onClick={() => {
                    editor.chain().focus().setBackgroundColor(sw.value).run();
                    setHighlightOpen(false);
                  }}
                />
              ))}
              <button
                type="button"
                className="swatch-clear"
                onClick={() => {
                  editor.chain().focus().unsetBackgroundColor().run();
                  setHighlightOpen(false);
                }}
              >
                清除
              </button>
            </div>
          )}
        </span>
        <select
          aria-label="行距"
          title="行距"
          disabled={!editable}
          value={state?.lineSpacing || ""}
          onChange={(e) => updateParagraphAttr("lineSpacing", e.target.value)}
        >
          <option value="">默认行距</option>
          <option value="1">1.0 倍行距</option>
          <option value="1.15">1.15 倍行距</option>
          <option value="1.5">1.5 倍行距</option>
          <option value="2">2.0 倍行距</option>
          <option value="3">3.0 倍行距</option>
        </select>
        <select
          aria-label="首行缩进"
          title="首行缩进"
          disabled={!editable}
          value={state?.indent || ""}
          onChange={(e) => updateParagraphAttr("indent", e.target.value)}
        >
          <option value="">缩进</option>
          <option value="0">0em 缩进</option>
          <option value="1">1em 缩进</option>
          <option value="2">2em 缩进</option>
          <option value="3">3em 缩进</option>
          <option value="4">4em 缩进</option>
        </select>
        <i />
        {buttons.map((b, i) => (
          <button
            type="button"
            key={i}
            title={b.title}
            aria-label={b.title}
            disabled={!editable}
            className={b.active ? "active" : ""}
            onClick={b.run}
          >
            <b.icon size={17} />
          </button>
        ))}
        <i />
        <select
          aria-label="页面缩放"
          title="页面缩放"
          value={String(zoom)}
          onChange={(e) => setZoom(Number(e.target.value) || 1)}
        >
          <option value="0.75">75%</option>
          <option value="0.9">90%</option>
          <option value="1">100%</option>
          <option value="1.15">115%</option>
          <option value="1.25">125%</option>
          <option value="1.5">150%</option>
        </select>
        <button
          type="button"
          title={focusMode ? "退出专注写作" : "专注写作"}
          aria-label="专注写作"
          aria-pressed={focusMode}
          className={focusMode ? "active" : ""}
          onClick={() => setFocusMode((v) => !v)}
        >
          {focusMode ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </EditorToolbar>
      </div>
      <input
        ref={imageInput}
        hidden
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f || !editable) return;
          try {
            const src = await readImage(f);
            if (!editor.isDestroyed && editor.isEditable)
              editor.chain().focus().setImage({ src }).run();
            setError("");
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      />
      {pasteText !== null && (
        <Modal title="粘贴文本" onClose={() => setPasteText(null)}>
          <textarea
            aria-label="要粘贴的文本"
            className="paste-text"
            autoFocus
            placeholder="在这里粘贴剪贴板内容"
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
          />
          <button
            className="primary"
            disabled={!pasteText || !editable}
            onClick={() => {
              setPasteText(null);
              editor.commands.focus();
              editor.view.pasteText(pasteText);
            }}
          >
            插入到正文
          </button>
        </Modal>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {link !== null && (
        <Modal title="插入链接" onClose={() => setLink(null)}>
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!editable) return;
              if (link && !/^(https?:\/\/|mailto:)/i.test(link)) {
                setError("请输入 http://、https:// 或 mailto: 地址");
                return;
              }
              if (link)
                editor
                  .chain()
                  .focus()
                  .extendMarkRange("link")
                  .setLink({ href: link })
                  .run();
              else editor.chain().focus().unsetLink().run();
              setLink(null);
              setError("");
            }}
          >
            <input
              aria-label="链接地址"
              className="text-input"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="https://"
            />
            <div className="modal-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  editor.chain().focus().unsetLink().run();
                  setLink(null);
                }}
              >
                移除链接
              </button>
              <button className="primary" type="submit">
                应用链接
              </button>
            </div>
          </form>
        </Modal>
      )}
      {mathModal && (
        <Modal
          title={mathModal.pos !== null ? "编辑数学公式" : "插入数学公式"}
          subtitle="支持标准 LaTeX 数学语法，实时渲染预览"
          onClose={() => setMathModal(null)}
        >
          <form
            className="form math-editor-form"
            onSubmit={(e) => {
              e.preventDefault();
              applyMath();
            }}
          >
            {mathModal.pos === null && (
              <div className="math-mode-switch" role="radiogroup" aria-label="公式显示模式">
                <label>
                  <input
                    type="radio"
                    name="mathMode"
                    checked={mathModal.mode === "inline"}
                    onChange={() => setMathModal({ ...mathModal, mode: "inline" })}
                  />
                  行内公式
                </label>
                <label>
                  <input
                    type="radio"
                    name="mathMode"
                    checked={mathModal.mode === "block"}
                    onChange={() => setMathModal({ ...mathModal, mode: "block" })}
                  />
                  块级居中公式
                </label>
              </div>
            )}
            <div className="math-templates">
              {MATH_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  className="secondary compact"
                  onClick={() => setMathModal({ ...mathModal, latex: tpl.latex })}
                >
                  {tpl.label}
                </button>
              ))}
            </div>
            <label>
              LaTeX 表达式
              <textarea
                aria-label="LaTeX 表达式"
                autoFocus
                rows={3}
                value={mathModal.latex}
                onChange={(e) => setMathModal({ ...mathModal, latex: e.target.value })}
                placeholder="例如：\frac{a}{b} 或 E = mc^2"
              />
            </label>
            <div
              className="math-preview-box"
              aria-label="公式预览"
              dangerouslySetInnerHTML={{
                __html: renderMathPreview(mathModal.latex, mathModal.mode === "block"),
              }}
            />
            <div className="modal-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setMathModal(null)}
              >
                取消
              </button>
              <button
                type="submit"
                className="primary"
                disabled={!mathModal.latex.trim()}
              >
                {mathModal.pos !== null ? "更新公式" : "插入公式"}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {footnoteModal && (
        <Modal
          title={footnoteModal.pos !== null ? "编辑脚注" : "插入脚注"}
          onClose={() => setFootnoteModal(null)}
        >
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              applyFootnote();
            }}
          >
            <label>
              脚注内容
              <textarea
                aria-label="脚注内容"
                autoFocus
                rows={3}
                maxLength={500}
                value={footnoteModal.text}
                onChange={(e) =>
                  setFootnoteModal({ ...footnoteModal, text: e.target.value })
                }
                placeholder="输入注释或引用来源…"
              />
            </label>
            <div className="modal-actions">
              {footnoteModal.pos !== null && editable && (
                <button
                  type="button"
                  className="secondary danger-outline"
                  onClick={() => {
                    const pos = footnoteModal.pos!;
                    const existing = editor.state.doc.nodeAt(pos);
                    if (existing) {
                      editor.view.dispatch(
                        editor.state.tr.delete(pos, pos + existing.nodeSize),
                      );
                    }
                    setFootnoteModal(null);
                  }}
                >
                  删除脚注
                </button>
              )}
              <button
                type="button"
                className="secondary"
                onClick={() => setFootnoteModal(null)}
              >
                取消
              </button>
              {editable && (
                <button
                  type="submit"
                  className="primary"
                  disabled={!footnoteModal.text.trim()}
                >
                  {footnoteModal.pos !== null ? "更新脚注" : "插入脚注"}
                </button>
              )}
            </div>
          </form>
        </Modal>
      )}
      {previewImage && (
        <Modal title="图片预览" wide onClose={() => setPreviewImage(null)}>
          <div className="word-image-lightbox">
            <img src={previewImage} alt="文档图片预览" />
          </div>
        </Modal>
      )}
      {searchOpen && (
        <div
          className="editor-search"
          role="search"
          aria-label="查找与替换"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              closeSearch();
            }
          }}
        >
          <input
            ref={searchInputRef}
            autoFocus
            aria-label="查找内容"
            placeholder="查找内容"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveMatch(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                jumpMatch(e.shiftKey ? -1 : 1);
              }
            }}
          />
          <button
            type="button"
            aria-label="上一处"
            disabled={!query}
            onClick={() => jumpMatch(-1)}
          >
            <ChevronUp size={14} aria-hidden="true" />
            上一处
          </button>
          <button
            type="button"
            aria-label="下一处"
            disabled={!query}
            onClick={() => jumpMatch(1)}
          >
            <ChevronDown size={14} aria-hidden="true" />
            下一处
          </button>
          <label className="search-case-toggle">
            <input
              type="checkbox"
              checked={caseSensitive}
              onChange={(e) => setCaseSensitive(e.target.checked)}
            />
            区分大小写
          </label>
          {editable && (
            <>
              <input
                aria-label="替换为"
                placeholder="替换为"
                value={replacement}
                onChange={(e) => setReplacement(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    replaceCurrent();
                  }
                }}
              />
              <button
                type="button"
                disabled={!query}
                onClick={replaceCurrent}
              >
                替换当前
              </button>
              <button type="button" disabled={!query} onClick={replaceAll}>
                全部替换
              </button>
            </>
          )}
          <span className="search-count" aria-live="polite">
            {message}
          </span>
          <button
            type="button"
            aria-label="关闭查找"
            onClick={closeSearch}
          >
            <X size={14} aria-hidden="true" />
            关闭
          </button>
        </div>
      )}
      <div className="word-body">
        {outlineOpen && !focusMode && (
          <WordOutline
            editor={editor}
            selectionFrom={state?.selectionFrom || 0}
            onClose={() => setOutlineOpen(false)}
          />
        )}
        <div className="word-canvas" ref={canvasRef}>
          {bubblePos && editable && !slashMenu && !imageFloat && (
            <div
              className="word-bubble-menu"
              role="toolbar"
              aria-label="划词快捷格式"
              style={{ top: bubblePos.top, left: bubblePos.left }}
              onMouseDown={(e) => e.preventDefault()}
            >
              <button
                type="button"
                aria-label="划词加粗"
                className={state?.bold ? "active" : ""}
                onClick={() => editor.chain().focus().toggleBold().run()}
              >
                <Bold size={15} />
              </button>
              <button
                type="button"
                aria-label="划词斜体"
                className={state?.italic ? "active" : ""}
                onClick={() => editor.chain().focus().toggleItalic().run()}
              >
                <Italic size={15} />
              </button>
              <button
                type="button"
                aria-label="划词下划线"
                className={state?.underline ? "active" : ""}
                onClick={() => editor.chain().focus().toggleUnderline().run()}
              >
                <Underline size={15} />
              </button>
              <button
                type="button"
                aria-label="划词高亮"
                className={state?.backgroundColor ? "active" : ""}
                onClick={() =>
                  state?.backgroundColor
                    ? editor.chain().focus().unsetBackgroundColor().run()
                    : editor.chain().focus().setBackgroundColor("#fef08a").run()
                }
              >
                <Highlighter size={15} />
              </button>
              <span className="bubble-color-wrap">
                <button
                  type="button"
                  aria-label="划词字体色"
                  onClick={() => setBubbleColorOpen((v) => !v)}
                >
                  <span
                    className="bubble-color-letter"
                    style={{ borderBottomColor: state?.color || "currentColor" }}
                  >
                    A
                  </span>
                </button>
                {bubbleColorOpen && (
                  <div className="bubble-color-popover">
                    {BUBBLE_COLORS.map((c) => (
                      <button
                        key={c.label}
                        type="button"
                        className="swatch-btn"
                        style={{
                          backgroundColor: c.value || "var(--palette-ink)",
                        }}
                        title={c.label}
                        aria-label={`划词字色 ${c.label}`}
                        onClick={() => {
                          const chain = editor.chain().focus();
                          if (c.value) chain.setColor(c.value).run();
                          else chain.unsetColor().run();
                          setBubbleColorOpen(false);
                        }}
                      />
                    ))}
                  </div>
                )}
              </span>
              <button
                type="button"
                aria-label="划词链接"
                className={state?.linkHref ? "active" : ""}
                onClick={() => setLink(editor.getAttributes("link").href || "")}
              >
                <Link2 size={15} />
              </button>
              <button
                type="button"
                aria-label="划词清除格式"
                onClick={clearFormatting}
              >
                <RemoveFormatting size={15} />
              </button>
            </div>
          )}
          {slashMenu && editable && (
            <div
              className="word-slash-menu"
              role="listbox"
              aria-label="斜杠插入命令"
              style={{ top: slashMenu.top, left: slashMenu.left }}
              onMouseDown={(e) => e.preventDefault()}
            >
              <div className="slash-head">插入区块</div>
              {slashCatalog.length ? (
                slashCatalog.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={idx === slashRef.current.index}
                    className={idx === slashRef.current.index ? "active" : ""}
                    onMouseEnter={() => setSlashIndex(idx)}
                    onClick={item.run}
                  >
                    <item.icon size={15} aria-hidden="true" />
                    <span>
                      <b>{item.label}</b>
                      <small>{item.desc}</small>
                    </span>
                  </button>
                ))
              ) : (
                <div className="slash-empty">没有匹配的插入项</div>
              )}
            </div>
          )}
          {imageFloat && !slashMenu && (
            <div
              className="word-image-toolbar"
              role="toolbar"
              aria-label="图片设置"
              style={{ top: imageFloat.top, left: imageFloat.left }}
              onMouseDown={(e) => e.preventDefault()}
            >
              {editable && (
                <>
                  {["25%", "50%", "75%", "100%"].map((w) => (
                    <button
                      key={w}
                      type="button"
                      className={imageFloat.width === w ? "active" : ""}
                      onClick={() =>
                        editor.chain().focus().updateAttributes("image", { width: w }).run()
                      }
                    >
                      {w}
                    </button>
                  ))}
                  <span className="toolbar-sep" />
                  {(
                    [
                      ["left", "左", AlignLeft],
                      ["center", "中", AlignCenter],
                      ["right", "右", AlignRight],
                    ] as const
                  ).map(([val, label, Icon]) => (
                    <button
                      key={val}
                      type="button"
                      aria-label={`图片${label}对齐`}
                      className={imageFloat.align === val ? "active" : ""}
                      onClick={() =>
                        editor.chain().focus().updateAttributes("image", { align: val }).run()
                      }
                    >
                      <Icon size={14} />
                    </button>
                  ))}
                  <span className="toolbar-sep" />
                </>
              )}
              <button
                type="button"
                aria-label="预览大图"
                onClick={() => setPreviewImage(imageFloat.src)}
              >
                <Eye size={14} />
                预览
              </button>
              {editable && (
                <button
                  type="button"
                  className="danger-text"
                  aria-label="删除图片"
                  onClick={() => editor.chain().focus().deleteSelection().run()}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          )}
          {calloutFloat && editable && !slashMenu && !bubblePos && !imageFloat && (
            <div
              className="word-callout-toolbar"
              role="toolbar"
              aria-label="提示框样式"
              style={{ top: calloutFloat.top, left: calloutFloat.left }}
              onMouseDown={(e) => e.preventDefault()}
            >
              {(
                [
                  ["info", "信息"],
                  ["tip", "提示"],
                  ["warning", "注意"],
                  ["danger", "警示"],
                ] as const
              ).map(([tone, label]) => (
                <button
                  key={tone}
                  type="button"
                  className={calloutFloat.tone === tone ? "active" : ""}
                  onClick={() =>
                    editor.chain().focus().updateAttributes("callout", { tone }).run()
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {state?.table && tableFloat && !slashMenu && !bubblePos && !imageFloat && (
            <div
              className="word-table-floating"
              role="toolbar"
              aria-label="表格操作"
              style={{ top: tableFloat.top, left: tableFloat.left }}
              onMouseDown={(e) => e.preventDefault()}
            >
              <span>表格</span>
              <button
                type="button"
                disabled={!editable}
                onClick={() => editor.chain().focus().addRowBefore().run()}
              >
                上方插行
              </button>
              <button
                type="button"
                disabled={!editable}
                onClick={() => editor.chain().focus().addRowAfter().run()}
              >
                下方插行
              </button>
              <button
                type="button"
                disabled={!editable}
                onClick={() => editor.chain().focus().addColumnBefore().run()}
              >
                左侧插列
              </button>
              <button
                type="button"
                disabled={!editable}
                onClick={() => editor.chain().focus().addColumnAfter().run()}
              >
                右侧插列
              </button>
              <button
                type="button"
                disabled={!editable || !state.canMerge}
                onClick={() => editor.chain().focus().mergeCells().run()}
              >
                合并
              </button>
              <button
                type="button"
                disabled={!editable || !state.canSplit}
                onClick={() => editor.chain().focus().splitCell().run()}
              >
                拆分
              </button>
              <span className="table-bg-wrap">
                <button
                  type="button"
                  disabled={!editable}
                  aria-expanded={cellBgOpen}
                  onClick={() => setCellBgOpen((v) => !v)}
                >
                  底色
                </button>
                {cellBgOpen && (
                  <div className="table-bg-popover" role="group" aria-label="单元格背景色">
                    {CELL_BG_SWATCHES.map((sw) => (
                      <button
                        key={sw.value}
                        type="button"
                        className="swatch-btn"
                        style={{ backgroundColor: sw.value }}
                        title={sw.label}
                        aria-label={`单元格底色 ${sw.label}`}
                        onClick={() => {
                          editor
                            .chain()
                            .focus()
                            .setCellAttribute("backgroundColor", sw.value)
                            .run();
                          setCellBgOpen(false);
                        }}
                      />
                    ))}
                    <button
                      type="button"
                      className="swatch-clear"
                      onClick={() => {
                        editor
                          .chain()
                          .focus()
                          .setCellAttribute("backgroundColor", null)
                          .run();
                        setCellBgOpen(false);
                      }}
                    >
                      清除
                    </button>
                  </div>
                )}
              </span>
              <button
                type="button"
                disabled={!editable}
                onClick={() => editor.chain().focus().deleteRow().run()}
              >
                删行
              </button>
              <button
                type="button"
                disabled={!editable}
                onClick={() => editor.chain().focus().deleteColumn().run()}
              >
                删列
              </button>
              <button
                type="button"
                className="danger-text"
                disabled={!editable}
                onClick={() => editor.chain().focus().deleteTable().run()}
              >
                删表
              </button>
            </div>
          )}
          {linkPopover && !slashMenu && !bubblePos && !imageFloat && (
            <div
              className="word-link-popover"
              role="toolbar"
              aria-label="链接操作"
              style={{ top: linkPopover.top, left: linkPopover.left }}
              onMouseDown={(e) => e.preventDefault()}
            >
              <span className="word-link-href" title={linkPopover.href}>
                {linkPopover.href}
              </span>
              {isSafeLinkHref(linkPopover.href) && (
                <a
                  href={linkPopover.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="word-link-btn"
                >
                  <ExternalLink size={13} aria-hidden="true" />
                  打开链接
                </a>
              )}
              <button
                type="button"
                className="word-link-btn"
                onClick={() => {
                  void copy(linkPopover.href).then(() => {
                    setLinkCopied(true);
                    setTimeout(() => setLinkCopied(false), 1600);
                  });
                }}
              >
                <Copy size={13} aria-hidden="true" />
                {linkCopied ? "已复制" : "复制"}
              </button>
              {editable && (
                <>
                  <button
                    type="button"
                    className="word-link-btn"
                    onClick={() => setLink(linkPopover.href)}
                  >
                    <Pencil size={13} aria-hidden="true" />
                    编辑
                  </button>
                  <button
                    type="button"
                    className="word-link-btn danger-text"
                    onClick={() => {
                      editor.chain().focus().extendMarkRange("link").unsetLink().run();
                      setLinkPopover(null);
                    }}
                  >
                    <Unlink size={13} aria-hidden="true" />
                    移除
                  </button>
                </>
              )}
            </div>
          )}
          <div className="page-ruler">
            {Array.from({ length: 15 }, (_, i) => (
              <span key={i}>{i || ""}</span>
            ))}
          </div>
          <div className="word-paper-zoom-wrap" style={zoom !== 1 ? { zoom } : undefined}>
            <EditorContent editor={editor} />
          </div>
          <div className="word-page-footer">
            <div className="word-stats-wrap">
              <button
                type="button"
                className="editor-word-count word-stats-trigger"
                aria-expanded={statsOpen}
                aria-label="查看详细字数统计"
                onClick={() => setStatsOpen((v) => !v)}
              >
                <BarChart3 size={13} aria-hidden="true" />
                <span>{state?.count} 字</span>
              </button>
              {statsOpen && stats && (
                <div className="word-stats-popover" role="region" aria-label="文档统计">
                  <h4>文档统计</h4>
                  <dl>
                    <div>
                      <dt>字符数（含空格）</dt>
                      <dd>{stats.charsWithSpaces}</dd>
                    </div>
                    <div>
                      <dt>字符数（不含空格）</dt>
                      <dd>{stats.charsNoSpaces}</dd>
                    </div>
                    <div>
                      <dt>词数</dt>
                      <dd>{stats.words}</dd>
                    </div>
                    <div>
                      <dt>段落数</dt>
                      <dd>{stats.paragraphs}</dd>
                    </div>
                    <div>
                      <dt>当前选中</dt>
                      <dd>{stats.selectedChars} 字</dd>
                    </div>
                    <div>
                      <dt>预计阅读时间</dt>
                      <dd>约 {stats.readingMinutes} 分钟</dd>
                    </div>
                  </dl>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function WordOutline({
  editor,
  selectionFrom,
  onClose,
}: {
  editor: NonNullable<ReturnType<typeof useEditor>>;
  selectionFrom: number;
  onClose: () => void;
}) {
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});
  const headings = useEditorState({
    editor,
    selector: ({ editor }) => {
      const entries: { position: number; level: number; text: string }[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "heading") {
          entries.push({
            position: pos,
            level: node.attrs.level,
            text: node.textContent,
          });
        }
        return !node.isTextblock;
      });
      return entries;
    },
  });

  let activePos = -1;
  for (const h of headings) {
    if (h.position <= selectionFrom) activePos = h.position;
    else break;
  }

  const rows: Array<{
    position: number;
    level: number;
    text: string;
    hasChildren: boolean;
    hidden: boolean;
  }> = [];
  const collapsedStack: number[] = [];
  for (let i = 0; i < headings.length; i++) {
    const h = headings[i];
    while (collapsedStack.length && collapsedStack[collapsedStack.length - 1] >= h.level) {
      collapsedStack.pop();
    }
    const hidden = collapsedStack.length > 0;
    const hasChildren = i + 1 < headings.length && headings[i + 1].level > h.level;
    rows.push({ ...h, hasChildren, hidden });
    if (hasChildren && collapsed[h.position]) {
      collapsedStack.push(h.level);
    }
  }

  return (
    <aside className="word-outline-sidebar" aria-label="文档大纲侧栏">
      <div className="word-outline-head">
        <strong>文档大纲</strong>
        <button
          type="button"
          className="icon-button"
          aria-label="收起大纲"
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </div>
      <nav className="word-outline-tree" aria-label="文档大纲">
        {rows.length ? (
          rows
            .filter((r) => !r.hidden)
            .map((h) => (
              <div
                key={h.position}
                className={`outline-node ${activePos === h.position ? "active" : ""}`}
                style={{ paddingLeft: `${8 + (h.level - 1) * 14}px` }}
              >
                {h.hasChildren ? (
                  <button
                    type="button"
                    className="outline-toggle"
                    aria-label={collapsed[h.position] ? "展开子章节" : "折叠子章节"}
                    onClick={() =>
                      setCollapsed((prev) => ({
                        ...prev,
                        [h.position]: !prev[h.position],
                      }))
                    }
                  >
                    {collapsed[h.position] ? (
                      <ChevronRight size={13} />
                    ) : (
                      <ChevronDown size={13} />
                    )}
                  </button>
                ) : (
                  <span className="outline-spacer" aria-hidden="true" />
                )}
                <button
                  type="button"
                  className="outline-item"
                  onClick={() => {
                    editor.commands.setTextSelection(h.position + 1);
                    editor.view.focus();
                    const heading = editor.view.nodeDOM(h.position);
                    if (heading instanceof HTMLElement)
                      heading.scrollIntoView({ behavior: "smooth", block: "center" });
                  }}
                >
                  <small>H{h.level}</small>
                  <span>{h.text || "无标题"}</span>
                </button>
              </div>
            ))
        ) : (
          <p className="outline-empty">为段落设置标题样式后，即可在这里快速浏览与跳转。</p>
        )}
      </nav>
    </aside>
  );
}
