import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import type * as Y from "yjs";
import { uuidv4 } from "lib0/random";
import {
  FileText,
  Sliders,
  BookOpen,
  MessageSquareText,
  Eye,
} from "lucide-react";
import { useOfficeAgent } from "./OfficeTools";

export type WordRibbonTab = "home" | "layout" | "references" | "review" | "view";

const TABS: { id: WordRibbonTab; label: string; icon: typeof FileText }[] = [
  { id: "home", label: "开始", icon: FileText },
  { id: "layout", label: "页面设置", icon: Sliders },
  { id: "references", label: "引用", icon: BookOpen },
  { id: "review", label: "审阅", icon: MessageSquareText },
  { id: "view", label: "视图", icon: Eye },
];

type Props = {
  editor: Editor;
  doc: Y.Doc;
  editable: boolean;
  activeTab: WordRibbonTab;
  onTabChange: (tab: WordRibbonTab) => void;
  hostRef: React.RefObject<HTMLDivElement | null>;
  canvasRef: React.RefObject<HTMLDivElement | null>;
  outlineOpen: boolean;
  onToggleOutline: () => void;
  onEditFootnote: () => void;
};

export default function WordProRibbon({
  editor,
  doc,
  editable,
  activeTab,
  onTabChange,
  hostRef,
  canvasRef,
  outlineOpen,
  onToggleOutline,
  onEditFootnote,
}: Props) {
  const agent = useOfficeAgent();
  const proMountRef = useRef<HTMLDivElement>(null);
  const [proReady, setProReady] = useState(false);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const latest = useRef({ agent, outlineOpen, onToggleOutline, onEditFootnote });
  latest.current = { agent, outlineOpen, onToggleOutline, onEditFootnote };

  useEffect(() => {
    const mountEl = proMountRef.current;
    const hostNode = hostRef.current;
    const wrapNode = canvasRef.current;
    if (!mountEl || !hostNode || !wrapNode || editor.isDestroyed) return;
    const hostEl: HTMLElement = hostNode;
    const wrapEl: HTMLElement = wrapNode;

    let cancelled = false;
    let cleanupFn: (() => void) | null = null;

    void Promise.all([
      import("../desktop-office/office.css"),
      import("../desktop-office/word-pages.mjs"),
      import("../desktop-office/renderer/ui.mjs"),
      import("../desktop-office/renderer/word-tools.mjs"),
    ]).then(([, pagesMod, uiMod, toolsMod]) => {
      if (cancelled || editor.isDestroyed || !mountEl.isConnected) return;

      const { wordPageSettings, wordPaperSizes, wordThemes, wordNoteRules } = pagesMod;
      const { editDialog, el, field, iconAction, selectField, toolGroup } = uiMod;
      const { wordLayoutTools, wordReferenceTools, wordReviewTools, wordTracking, wordViews } =
        toolsMod;

      const extras = doc.getMap<any>("harness:properties");
      const toast = (msg: string) => latest.current.agent?.notify(msg);
      const getProps = () => extras.toJSON();
      const getContent = () => ({ ...editor.getJSON(), ...getProps() });

      const paperEl = wrapEl.querySelector<HTMLElement>(".word-page") || wrapEl;
      const masthead = el("div", "word-page-header");
      masthead.hidden = true;
      const foot = el("div", "word-page-footer-meta");
      foot.hidden = true;
      const overlay = el("div", "word-page-watermark");
      overlay.setAttribute("aria-hidden", "true");
      overlay.hidden = true;

      // Insert visual page metadata elements into canvas cleanly (outside ProseMirror DOM)
      const paperShell = paperEl.parentElement;
      if (paperShell) {
        paperShell.classList.add("word-paper-shell");
        paperShell.insertBefore(masthead, paperEl);
        paperShell.insertBefore(overlay, paperEl);
        paperShell.appendChild(foot);
      }

      const trackingPlugin = wordTracking(() => Boolean(getProps().review?.tracking));
      editor.registerPlugin(trackingPlugin);

      function insertBlock(block: any) {
        const { $from } = editor.state.selection;
        const position = $from.depth > 1 ? $from.after(1) : null;
        const chain = editor.chain().focus();
        if (position === editor.state.doc.content.size) {
          chain
            .insertContentAt(position, [
              ...(Array.isArray(block) ? block : [block]),
              { type: "paragraph" },
            ])
            .run();
        } else if (position !== null) {
          chain.insertContentAt(position, block).run();
        } else {
          chain.insertContent(block).run();
        }
      }

      function currentSection() {
        const target = editor.state.selection.from;
        let section: { node?: any; pos?: number; index: number } = { index: 0 };
        editor.state.doc.forEach((node: any, pos: number) => {
          if (pos <= target && node.type.name === "wordBlock" && node.attrs.kind === "section") {
            section = { node, pos, index: section.index + 1 };
          }
        });
        return section;
      }

      function activeSettings() {
        return wordPageSettings({
          ...getProps().pageSettings,
          ...currentSection().node?.attrs.settings,
        });
      }

      function applyPageSettings(patch: Record<string, any>, scope: string) {
        if (!editable) return;
        const { node, pos } = currentSection();
        const props = getProps();
        const tr = editor.state.tr.setMeta("wordReview", true);
        const revision = (stored: any, before: any) =>
          stored ?? (props.review?.tracking ? { id: uuidv4(), created: Date.now(), before } : null);
        if (node && typeof pos === "number" && scope === "section") {
          const before = node.attrs.settings;
          tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            settings: { ...before, ...patch },
            sectionRevision: revision(node.attrs.sectionRevision, before),
          });
        } else {
          const before = props.pageSettings;
          doc.transact(() => {
            const rev = revision(props.pageSettingsRevision, before ?? null);
            if (rev) extras.set("pageSettingsRevision", rev);
            extras.set("pageSettings", { ...wordPageSettings(before), ...patch });
          });
          if (scope === "all") {
            editor.state.doc.forEach((block: any, offset: number) => {
              const settings = block.attrs.settings;
              if (
                block.type.name !== "wordBlock" ||
                block.attrs.kind !== "section" ||
                !settings ||
                !Object.keys(patch).some((key) => Object.hasOwn(settings, key))
              )
                return;
              const retained = Object.fromEntries(
                Object.entries(settings).filter(([key]) => !Object.hasOwn(patch, key)),
              );
              tr.setNodeMarkup(offset, undefined, {
                ...block.attrs,
                settings: retained,
                sectionRevision: revision(block.attrs.sectionRevision, settings),
              });
            });
          }
        }
        if (tr.docChanged) editor.view.dispatch(tr);
        drawPageSettings();
        layoutCommands.refresh();
      }

      let lastPage = "";
      function drawPageSettings() {
        const section = currentSection();
        const settings = activeSettings();
        const props = getProps();
        lastPage = JSON.stringify([section.index, settings]);
        paperEl.dataset.wordSection = String(section.index + 1);
        const dimensions = (wordPaperSizes as any)[settings.size] || wordPaperSizes.A4;
        const landscape = settings.orientation === "landscape";
        const width = landscape ? dimensions.height : dimensions.width;
        const height = landscape ? dimensions.width : dimensions.height;
        const hasCustom = Boolean(props.pageSettings || section.node?.attrs.settings);
        paperEl.classList.toggle("word-paper-custom", hasCustom);
        if (hasCustom) {
          paperEl.style.setProperty("--word-width", (width * 780) / 11906 + "px");
          paperEl.style.setProperty("--word-height", (height * 780) / 11906 + "px");
          for (const side of ["top", "right", "bottom", "left"] as const) {
            paperEl.style.setProperty(
              "--word-" + side,
              (settings[side] + (side === "left" ? settings.gutter : 0)) * 2.5 + "px",
            );
          }
          paperEl.style.setProperty("--word-columns", String(settings.columns));
        } else {
          for (const prop of [
            "--word-width",
            "--word-height",
            "--word-top",
            "--word-right",
            "--word-bottom",
            "--word-left",
            "--word-columns",
          ]) {
            paperEl.style.removeProperty(prop);
          }
        }
        const themeKey = wordPageSettings(props.pageSettings).theme;
        const theme = (wordThemes as any)[themeKey] || wordThemes.default;
        paperEl.style.setProperty("--word-theme-font", '"' + theme.font + '"');
        paperEl.style.setProperty("--word-theme-heading", theme.heading);
        paperEl.style.setProperty("--word-theme-ink", theme.ink);
        masthead.textContent = settings.header;
        foot.textContent = [
          settings.footer,
          settings.pageNumbers ? String(settings.pageNumberStart) : "",
        ]
          .filter(Boolean)
          .join("　");
        for (const [cls, enabled] of [
          ["word-vertical", settings.vertical],
          ["word-manuscript", settings.manuscript],
          ["word-number-lines", settings.lineNumbers],
        ] as const) {
          paperEl.classList.toggle(cls, enabled);
        }
        if (settings.background) paperEl.style.backgroundColor = settings.background;
        else paperEl.style.removeProperty("background-color");
        paperEl.style.setProperty("--word-page-border", settings.border || "transparent");
        overlay.textContent = settings.watermark;
        overlay.hidden = !settings.watermark;
        masthead.hidden = !masthead.textContent;
        foot.hidden = !foot.textContent;
      }

      function scopePicker() {
        const { index } = currentSection();
        return selectField(
          "页面设置应用范围",
          [
            ["section", "当前第 " + (index + 1) + " 节"],
            ["all", "整份文档"],
          ],
          "section",
        );
      }

      function check(label: string, checked: boolean) {
        const input = field("input", label) as HTMLInputElement;
        input.type = "checkbox";
        input.checked = checked;
        return input;
      }

      function editPageSettings() {
        const settings = activeSettings();
        const target = scopePicker() as HTMLSelectElement;
        const paper = selectField(
          "纸张大小",
          Object.entries(wordPaperSizes).map(([key, sz]: [string, any]) => [key, sz.label]),
          settings.size,
        ) as HTMLSelectElement;
        const orientation = selectField(
          "纸张方向",
          [
            ["portrait", "纵向"],
            ["landscape", "横向"],
          ],
          settings.orientation,
        ) as HTMLSelectElement;
        const columns = selectField(
          "正文分栏",
          [
            ["1", "一栏"],
            ["2", "两栏"],
            ["3", "三栏"],
          ],
          String(settings.columns),
        ) as HTMLSelectElement;
        const margins = [
          ["top", "上边距"],
          ["bottom", "下边距"],
          ["left", "左边距"],
          ["right", "右边距"],
        ].map(([key, label]) => {
          const input = field("input", label, String((settings as any)[key])) as HTMLInputElement;
          Object.assign(input, { type: "number", min: "8", max: "50", step: "any", required: true });
          return [key, label, input] as const;
        });
        const gutter = field("input", "装订线毫米", String(settings.gutter)) as HTMLInputElement;
        Object.assign(gutter, { type: "number", min: "0", max: "35", step: "any", required: true });
        editDialog(
          hostEl,
          "纸张与页边距",
          [
            ["应用范围", target],
            ["纸张大小", paper],
            ["纸张方向", orientation],
            ["正文分栏", columns],
            ["装订线（毫米）", gutter],
            ...margins.map(([, label, input]) => [label + "（毫米）", input] as [string, HTMLElement]),
          ],
          () => {
            const values = Object.fromEntries(
              margins.map(([key, , input]) => [key, input.valueAsNumber]),
            );
            const sizeSpec = (wordPaperSizes as any)[paper.value];
            const width =
              (sizeSpec[orientation.value === "portrait" ? "width" : "height"] / 1440) * 25.4;
            if (width - values.left - values.right - gutter.valueAsNumber < Number(columns.value) * 26) {
              return "正文区太窄，请减小边距或减少分栏。";
            }
            applyPageSettings(
              {
                ...values,
                size: paper.value,
                orientation: orientation.value,
                columns: Number(columns.value),
                gutter: gutter.valueAsNumber,
              },
              target.value,
            );
          },
        );
      }

      function editPageText() {
        const settings = activeSettings();
        const target = scopePicker() as HTMLSelectElement;
        const header = field("input", "页眉文字", settings.header) as HTMLInputElement;
        const footer = field("input", "页脚文字", settings.footer) as HTMLInputElement;
        header.maxLength = footer.maxLength = 250;
        const pageNumbers = check("显示页码", settings.pageNumbers);
        const start = field("input", "页码起始值", String(settings.pageNumberStart)) as HTMLInputElement;
        Object.assign(start, { type: "number", min: "1", max: "9999", required: true });
        const first = check("首页不同", settings.firstDifferent);
        const even = check("奇偶页不同", settings.evenDifferent);
        const restart = check("本节重新编号", settings.restartPageNumbers);
        const variants = [
          ["firstHeader", "首页页眉"],
          ["firstFooter", "首页页脚"],
          ["evenHeader", "偶数页页眉"],
          ["evenFooter", "偶数页页脚"],
        ].map(([key, label]) => {
          const input = field("input", label, (settings as any)[key]) as HTMLInputElement;
          input.maxLength = 250;
          return { key, name: label, input };
        });
        editDialog(
          hostEl,
          "页眉、页脚与页码",
          [
            ["应用范围", target],
            ["页眉文字", header],
            ["页脚文字", footer],
            ["显示页码", pageNumbers],
            ["起始页码", start],
            ["本节重新编号", restart],
            ["首页不同", first],
            ["奇偶页不同", even],
            ...variants.map(({ name: label, input }) => [label, input] as [string, HTMLElement]),
          ],
          () => {
            applyPageSettings(
              {
                header: header.value,
                footer: footer.value,
                pageNumbers: pageNumbers.checked,
                pageNumberStart: start.valueAsNumber,
                restartPageNumbers: restart.checked,
                firstDifferent: first.checked,
                evenDifferent: even.checked,
                ...Object.fromEntries(variants.map(({ key, input }) => [key, input.value])),
              },
              target.value,
            );
          },
        );
      }

      function editTheme() {
        const active = wordPageSettings(getProps().pageSettings).theme;
        const theme = selectField(
          "Word 主题",
          Object.entries(wordThemes).map(([id, value]: [string, any]) => [id, value.label]),
          active,
        ) as HTMLSelectElement;
        editDialog(hostEl, "Word 主题", [["主题", theme]], () =>
          applyPageSettings({ theme: theme.value }, "all"),
        );
      }

      function editNoteSeparators() {
        const settings = wordPageSettings(getProps().pageSettings);
        const footRule = selectField(
          "脚注分隔线",
          Object.entries(wordNoteRules),
          settings.footnoteRule,
        ) as HTMLSelectElement;
        const endRule = selectField(
          "尾注分隔线",
          Object.entries(wordNoteRules),
          settings.endnoteRule,
        ) as HTMLSelectElement;
        editDialog(
          hostEl,
          "脚注与尾注分隔线",
          [
            ["脚注", footRule],
            ["尾注", endRule],
          ],
          () =>
            applyPageSettings(
              { footnoteRule: footRule.value, endnoteRule: endRule.value },
              "all",
            ),
        );
      }

      function navigateSections() {
        const options: [string, string][] = [["1", "第 1 节"]];
        const offsets = [1];
        editor.state.doc.forEach((node: any, pos: number) => {
          if (node.type.name !== "wordBlock" || node.attrs.kind !== "section") return;
          offsets.push(pos + node.nodeSize + 1);
          options.push([String(offsets.length), "第 " + offsets.length + " 节"]);
        });
        const section = selectField(
          "选择章节",
          options,
          String(currentSection().index + 1),
        ) as HTMLSelectElement;
        editDialog(hostEl, "章节导航", [["章节", section]], () => {
          editor.commands.focus(
            Math.min(offsets[Number(section.value) - 1], editor.state.doc.content.size),
          );
        }, "跳转");
      }

      function editNote(id?: string, kind: "footnote" | "endnote" = "footnote") {
        if (kind === "footnote" && !id) {
          latest.current.onEditFootnote();
          return;
        }
        const label = kind === "footnote" ? "脚注" : "尾注";
        const { selection } = editor.state;
        let node: any =
          (selection as any).node?.type.name === kind
            ? (selection as any).node
            : selection.$from.nodeBefore;
        let pos = (selection as any).node === node ? selection.from : selection.from - 1;
        if (id) {
          editor.state.doc.descendants((item: any, offset: number) => {
            if (item.type.name === kind && item.attrs.id === id) {
              node = item;
              pos = offset;
            }
          });
        }
        const existing = node?.type.name === kind;
        const note = field("textarea", label + "内容", existing ? node.attrs.text : "") as HTMLTextAreaElement;
        note.maxLength = 2000;
        editDialog(
          hostEl,
          (existing ? "编辑" : "插入") + label,
          [[label + (existing ? "内容（留空删除）" : "内容"), note]],
          () => {
            const text = note.value.trim();
            if (!text) {
              if (!existing) return "请输入" + label + "内容。";
              editor.view.dispatch(editor.state.tr.delete(pos, pos + 1));
            } else if (existing) {
              editor.view.dispatch(
                editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, text }),
              );
            } else {
              editor
                .chain()
                .focus()
                .insertContentAt(selection.to, {
                  type: kind,
                  attrs: { id: uuidv4(), text },
                })
                .run();
            }
          },
        );
      }

      const context = {
        fileName: () => latest.current.agent?.name || "文档",
        draftPrompt: (prompt: string) => latest.current.agent?.openAgent(prompt),
      };

      const outlineBridgeBtn = iconAction("outline", "显示或隐藏文档大纲", () => {
        latest.current.onToggleOutline();
        outlineBridgeBtn.setAttribute("aria-pressed", String(!latest.current.outlineOpen));
      });
      outlineBridgeBtn.setAttribute("aria-pressed", String(latest.current.outlineOpen));

      const layoutCommands = wordLayoutTools(
        hostEl,
        editor,
        activeSettings,
        (patch: Record<string, any>) => applyPageSettings(patch, "section"),
        insertBlock,
        toast,
      );
      const references = wordReferenceTools(
        hostEl,
        editor,
        insertBlock,
        editNote,
        toast,
        context,
        editNoteSeparators,
      );
      const review = wordReviewTools(
        hostEl,
        editor,
        wrapEl,
        getContent,
        (patch: Record<string, any>) => {
          doc.transact(() => {
            extras.set("review", { ...(getProps().review || {}), ...patch });
          });
          review.refresh();
        },
        toast,
        context,
      );
      const views = wordViews(
        hostEl,
        wrapEl,
        paperEl,
        editor,
        outlineBridgeBtn,
        context,
        getContent,
      );

      const pagePanels: Record<Exclude<WordRibbonTab, "home">, HTMLElement> = {
        layout: el("div", "office-tool-page"),
        references: el("div", "office-tool-page"),
        review: el("div", "office-tool-page"),
        view: el("div", "office-tool-page"),
      };
      const panelLabels: Record<Exclude<WordRibbonTab, "home">, string> = {
        layout: "页面设置",
        references: "引用",
        review: "审阅",
        view: "视图",
      };
      for (const [key, panel] of Object.entries(pagePanels) as [
        Exclude<WordRibbonTab, "home">,
        HTMLElement,
      ][]) {
        panel.dataset.ribbonPage = key;
        panel.setAttribute("role", "group");
        panel.setAttribute("aria-label", panelLabels[key]);
        panel.hidden = activeTabRef.current !== key;
      }

      pagePanels.layout.append(
        toolGroup(
          iconAction("margins", "纸张与页边距", editPageSettings),
          iconAction("page-break", "插入分页符", () => insertBlock({ type: "pageBreak" })),
          iconAction("header-footer", "页眉、页脚与页码", editPageText),
          iconAction("palette", "编辑 Word 主题", editTheme),
          iconAction("chapters", "章节导航", navigateSections),
        ),
        ...layoutCommands.groups,
      );
      pagePanels.references.append(...references.groups);
      pagePanels.review.append(...review.groups);
      pagePanels.view.append(...views);

      for (const panel of Object.values(pagePanels)) {
        for (const btn of panel.querySelectorAll("button")) {
          btn.addEventListener("mousedown", (ev) => ev.preventDefault());
        }
      }

      mountEl.replaceChildren(...Object.values(pagePanels));

      const onTx = () => {
        if (editor.isDestroyed) return;
        const sig = JSON.stringify([currentSection().index, activeSettings()]);
        if (lastPage !== sig) {
          drawPageSettings();
          layoutCommands.refresh();
        }
      };
      const onUpdate = () => {
        if (editor.isDestroyed) return;
        references.refresh();
      };
      const onExtras = () => {
        if (editor.isDestroyed) return;
        drawPageSettings();
        layoutCommands.refresh();
        review.refresh();
      };

      editor.on("transaction", onTx);
      editor.on("update", onUpdate);
      extras.observe(onExtras);
      drawPageSettings();
      layoutCommands.refresh();
      references.refresh();
      review.refresh();
      setProReady(true);

      cleanupFn = () => {
        editor.off("transaction", onTx);
        editor.off("update", onUpdate);
        extras.unobserve(onExtras);
        try {
          editor.unregisterPlugin(trackingPlugin.spec.key!);
        } catch {
          /* ignore */
        }
        masthead.remove();
        foot.remove();
        overlay.remove();
        wrapEl.parentElement?.querySelectorAll(".word-split").forEach((n) => n.remove());
        editor.view?.dom?.parentElement
          ?.querySelectorAll(".word-original-preview")
          .forEach((n) => n.remove());
        mountEl.replaceChildren();
      };
    });

    return () => {
      cancelled = true;
      cleanupFn?.();
    };
  }, [editor, doc, editable]);

  useEffect(() => {
    const mountEl = proMountRef.current;
    if (!mountEl) return;
    for (const panel of mountEl.querySelectorAll<HTMLElement>(".office-tool-page")) {
      panel.hidden = panel.dataset.ribbonPage !== activeTab;
    }
  }, [activeTab, proReady]);

  return (
    <div className="word-pro-ribbon">
      <div className="office-ribbon-sections word-ribbon-tabs" role="group" aria-label="工具分类">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              className={`office-ribbon-section ${active ? "active" : ""}`}
              aria-pressed={active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onTabChange(tab.id)}
            >
              <span className="office-tool-icon" aria-hidden="true">
                <Icon size={15} />
              </span>
              <span>{tab.label}</span>
            </button>
          );
        })}
        <label className="sr-only">
          编辑工具栏分页
          <select
            aria-label="编辑工具栏分页"
            tabIndex={-1}
            value={activeTab}
            onChange={(e) => onTabChange(e.target.value as WordRibbonTab)}
          >
            {TABS.map((tab) => (
              <option key={tab.id} value={tab.id}>
                {tab.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div
        className="office-ribbon-row word-pro-panel-row"
        hidden={activeTab === "home"}
        ref={proMountRef}
      />
    </div>
  );
}
