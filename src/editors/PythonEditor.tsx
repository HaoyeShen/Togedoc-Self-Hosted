import EditorToolbar from "../components/EditorToolbar";
import PythonConsole from "../python/PythonConsole";
import { useEffect, useRef, useState } from "react";
import { EditorState } from "@codemirror/state";
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLineGutter,
} from "@codemirror/view";
import {
  defaultKeymap,
  indentMore,
  indentLess,
  indentWithTab,
  toggleComment,
} from "@codemirror/commands";
import {
  bracketMatching,
  defaultHighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { python } from "@codemirror/lang-python";
import { yCollab, yUndoManagerKeymap } from "y-codemirror.next";
import type { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import {
  Code2,
  Download,
  FileInput,
  IndentDecrease,
  IndentIncrease,
} from "lucide-react";

type Props = {
  doc: Y.Doc;
  editable: boolean;
  awareness?: Awareness;
  downloadName?: string;
};

export default function PythonEditor({
  doc,
  editable,
  awareness,
  downloadName,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const source = doc.getText("source");
    const undo = editable
      ? new Y.UndoManager(source, { trackedOrigins: new Set() })
      : false;
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: source.toString(),
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          python(),
          bracketMatching(),
          syntaxHighlighting(defaultHighlightStyle),
          indentOnInput(),
          indentUnit.of("    "),
          EditorState.tabSize.of(4),
          EditorState.readOnly.of(!editable),
          EditorView.editable.of(editable),
          EditorView.contentAttributes.of({
            "aria-label": "Python 源代码",
            "aria-readonly": String(!editable),
            "aria-multiline": "true",
            spellcheck: "false",
            autocapitalize: "off",
            ...(!editable ? { tabindex: "0" } : {}),
          }),
          yCollab(source, awareness, { undoManager: undo }),
          keymap.of(
            editable
              ? [...yUndoManagerKeymap, indentWithTab, ...defaultKeymap]
              : defaultKeymap,
          ),
        ],
      }),
    });
    view.current = editor;
    return () => {
      view.current = null;
      editor.destroy();
      if (undo) undo.destroy();
    };
  }, [doc, editable, awareness]);

  function command(action: (editor: EditorView) => boolean) {
    const editor = view.current;
    if (editable && editor) {
      action(editor);
      editor.focus();
    }
  }
  async function insertFile(file?: File) {
    const editor = view.current;
    if (!file || !editor || !editable) return;
    if (file.size > 512 * 1024) {
      setError("文件过大（上限 512 KB），请拆分后导入。");
      return;
    }
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer(),
      );
      if (text.includes("\0")) throw new Error();
      if (view.current !== editor) return;
      editor.dispatch(
        editor.state.replaceSelection(text.replace(/\r\n?/g, "\n")),
      );
      editor.focus();
      setError("");
    } catch {
      setError("无法读取文件，请选择 UTF-8 编码的 .py 文本文件。");
    }
  }
  function download() {
    if (!downloadName) return;
    const url = URL.createObjectURL(
      new Blob([doc.getText("source").toString()], {
        type: "text/plain;charset=utf-8",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = /\.py$/i.test(downloadName)
      ? downloadName
      : downloadName + ".py";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  return (
    <div className="python-editor" onKeyDownCapture={e=>{
      if ((e.ctrlKey || e.metaKey) && e.key==="Enter" && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing && host.current?.contains(e.target as Node)) {
        e.preventDefault();e.stopPropagation();
        if (!e.repeat) e.currentTarget.querySelector<HTMLButtonElement>("[data-run-python]")?.click();
      }
    }}>
      <EditorToolbar className="python-toolbar">
        <span className="python-language">
          <Code2 size={17} />
          Python
        </span>
        {editable && (
          <>
            <button
              onClick={() => command(indentMore)}
              title="增加缩进"
              aria-label="增加缩进"
            >
              <IndentIncrease size={17} />
            </button>
            <button
              onClick={() => command(indentLess)}
              title="减少缩进"
              aria-label="减少缩进"
            >
              <IndentDecrease size={17} />
            </button>
            <button onClick={() => command(toggleComment)}>切换注释</button>
            <button onClick={() => picker.current?.click()}>
              <FileInput size={16} />
              插入 .py
            </button>
            <input
              hidden
              ref={picker}
              type="file"
              aria-label="选择 Python 文件"
              accept=".py"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                void insertFile(file);
              }}
            />
          </>
        )}
        {downloadName && (
          <button onClick={download}>
            <Download size={16} />
            下载 .py
          </button>
        )}
      </EditorToolbar>
      {error && (
        <div role="alert" className="form-error">
          {error}
        </div>
      )}
      <div className="python-surface" ref={host} />
      <PythonConsole key={doc.guid} doc={doc} />
    </div>
  );
}
