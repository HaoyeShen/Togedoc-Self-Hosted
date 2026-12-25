import { wordExtensions } from "../desktop-office/word-schema.mjs";
import EditorToolbar from "../components/EditorToolbar";
import {useEditorMenu} from "../components/ContextMenu";
import { useEffect, useRef, useState } from "react";
import { useEditor, EditorContent, useEditorState } from "@tiptap/react";
import FontColor from "../components/FontColor";
import StarterKit from "@tiptap/starter-kit";
import Collaboration from "@tiptap/extension-collaboration";
import Placeholder from "@tiptap/extension-placeholder";
import { readImage } from "../images";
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
  Quote,
  Undo2,
  Redo2,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Minus,
  Strikethrough,
} from "lucide-react";
export default function WordEditor({
  doc,
  editable,
}: {
  doc: Y.Doc;
  editable: boolean;
}) {
  const imageInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const editor = useEditor(
    {
      extensions: [
        ...wordExtensions.map(ext => ext.name === "starterKit"
          ? StarterKit.configure({ undoRedo: false, link: { openOnClick: false } })
          : ext.name === "tableKit" ? ext.configure({ table: { resizable: true } }) : ext),
        Collaboration.configure({ document: doc }),
        Placeholder.configure({ placeholder: "在这里写下第一个想法…" }),
      ],
      editable,
      editorProps: {
        attributes: { class: "word-page", "aria-label": "文档内容" },
      },
    },
    [doc],
  );
  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);
  const state = useEditorState({
    editor,
    selector: ({ editor }) =>
      editor?.schema && !editor.isDestroyed
        ? {
            fontSize: editor.getAttributes("textStyle").fontSize || "",
            color: editor.getAttributes("textStyle").color,
            bold: editor.isActive("bold"),
            italic: editor.isActive("italic"),
            underline: editor.isActive("underline"),
            heading: editor.getAttributes("heading").level || 0,
            table: editor.isActive("table"),
            count: editor.getText().length || 0,
          }
        : {
            fontSize: "",
            color: undefined,
            bold: false,
            italic: false,
            underline: false,
            heading: 0,
            table: false,
            count: 0,
          },
  });
  const [searchOpen,setSearchOpen]=useState(false),[query,setQuery]=useState(""),[replacement,setReplacement]=useState(""),[message,setMessage]=useState("");
  function matches(){
    const result:{from:number;to:number}[]=[];
    if(!editor || !query)return result;
    editor.state.doc.descendants((node,pos)=>{
      if(!node.isTextblock)return true;
      const text=node.textBetween(0,node.content.size,"","\ufffc");
      let index=text.indexOf(query);
      while(index>=0){result.push({from:pos+1+index,to:pos+1+index+query.length});index=text.indexOf(query,index+query.length);}
      return false;
    });
    return result;
  }
  function nextMatch(){
    if(!editor)return;
    const hits=matches();
    if(!hits.length){setMessage("没有找到匹配内容");return;}
    const hit=hits.find(h=>h.from>=editor.state.selection.to)||hits[0];
    editor.chain().focus().setTextSelection(hit).scrollIntoView().run();setMessage(`${hits.indexOf(hit)+1} / ${hits.length}`);
  }
  function replaceAll(){
    if(!editor || !editable)return;
    const hits=matches(),tr=editor.state.tr;
    for(const hit of hits.reverse())tr.insertText(replacement,hit.from,hit.to);
    if(hits.length)editor.view.dispatch(tr);
    setMessage(`已替换 ${hits.length} 处`);
  }
  const [pasteText,setPasteText]=useState<string|null>(null);
  function clipboardSelection(cut:boolean){
    if(!editor || (cut && !editable))return;
    editor.commands.focus();
    if(!document.execCommand(cut?"cut":"copy"))setError("请用系统快捷键复制或剪切所选文字");
  }
  const context=useEditorMenu(()=>[
    {label:"复制",disabled:editor?.state.selection.empty??true,run:()=>clipboardSelection(false)},
    {label:"剪切",disabled:!editable || (editor?.state.selection.empty??true),run:()=>clipboardSelection(true)},
    {label:"粘贴文本…",disabled:!editable,run:()=>setPasteText("")},
    {label:"查找与替换",run:()=>setSearchOpen(true)},
    {label:"插入今天日期",disabled:!editable,run:()=>{editor?.chain().focus().insertContent(new Date().toLocaleDateString("zh-CN")).run();}},
    {label:"插入分隔线",disabled:!editable,run:()=>{editor?.chain().focus().setHorizontalRule().run();}},
    {label:"全选正文",run:()=>{editor?.chain().focus().selectAll().run();}}
  ],p=>{
    if(!editor || !p.anchor.closest(".word-page"))return;
    const hit=editor.view.posAtCoords({left:p.x,top:p.y});
    const sel=editor.state.selection;
    if(hit && (sel.empty || hit.pos<sel.from || hit.pos>sel.to))editor.commands.setTextSelection(hit.pos);
  });
  if (!editor) return null;
  const buttons = [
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
      run: () => setLink(editor.getAttributes("link").href || ""),
    },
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
      run: () => editor.chain().focus().toggleStrike().run(),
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
      icon: Quote,
      title: "引用",
      run: () => editor.chain().focus().toggleBlockquote().run(),
    },
    {
      icon: Minus,
      title: "分隔线",
      run: () => editor.chain().focus().setHorizontalRule().run(),
    },
  ];
  return (
    <div className="word-editor" {...context.handlers} onKeyDownCapture={e=>{
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing && e.key.toLowerCase()==="f") {
        e.preventDefault();setSearchOpen(true);
        e.currentTarget.querySelector<HTMLInputElement>('[aria-label="查找内容"]')?.focus();
      }
    }}>{context.menu}
      <EditorToolbar>
        <button aria-expanded={outlineOpen} onClick={() => setOutlineOpen(!outlineOpen)}>文档大纲</button>
        <button aria-pressed={searchOpen} onClick={()=>setSearchOpen(v=>!v)}>查找与替换</button>
        <button
          title="撤销"
          aria-label="撤销"
          disabled={!editable}
          onClick={() => editor.chain().focus().undo().run()}
        >
          <Undo2 size={17} />
        </button>
        <button
          title="重做"
          aria-label="重做"
          disabled={!editable}
          onClick={() => editor.chain().focus().redo().run()}
        >
          <Redo2 size={17} />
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
                  .toggleHeading({ level: Number(e.target.value) as 1 | 2 | 3 | 4 | 5 | 6 })
                  .run()
              : editor.chain().focus().setParagraph().run()
          }
        >
          <option value={0}>正文</option>
          <option value={1}>标题 1</option>
          <option value={2}>标题 2</option>
          {[3, 4, 5, 6].map(level => <option key={level} value={level}>标题 {level}</option>)}
        </select>
        <i />
        <select aria-label="字号" value={state?.fontSize || ""} disabled={!editable}
          onChange={e => {
            const chain = editor.chain().focus();
            if (e.target.value) chain.setFontSize(e.target.value).run();
            else chain.unsetFontSize().run();
          }}>
          <option value="">默认字号</option>
          {Array.from(new Set(["9pt","10.5pt","12pt","14pt","16pt","18pt","20pt","24pt","28pt","36pt","48pt",state?.fontSize].filter(Boolean))).map(size =>
            <option value={size} key={size}>{size}</option>)}
        </select>
        <FontColor value={state?.color} fallback="#45553b" disabled={!editable}
          onChange={(color) => {
            const chain = editor.chain().focus();
            if (color) chain.setColor(color).run();
            else chain.unsetColor().run();
          }} />
        {buttons.map((b, i) => (
          <button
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
      </EditorToolbar>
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
      {state?.table && (
        <div className="editor-toolbar table-tools">
          <span>表格</span>
          <button
            disabled={!editable}
            onClick={() => editor.chain().focus().addRowAfter().run()}
          >
            插入行
          </button>
          <button
            disabled={!editable}
            onClick={() => editor.chain().focus().addColumnAfter().run()}
          >
            插入列
          </button>
          <button
            disabled={!editable}
            onClick={() => editor.chain().focus().deleteRow().run()}
          >
            删除行
          </button>
          <button
            disabled={!editable}
            onClick={() => editor.chain().focus().deleteColumn().run()}
          >
            删除列
          </button>
          <button
            disabled={!editable}
            onClick={() => editor.chain().focus().deleteTable().run()}
          >
            删除表格
          </button>
        </div>
      )}
      {pasteText!==null && <Modal title="粘贴文本" onClose={()=>setPasteText(null)}>
        <textarea aria-label="要粘贴的文本" className="paste-text" autoFocus placeholder="在这里粘贴剪贴板内容" value={pasteText} onChange={e=>setPasteText(e.target.value)}/>
        <button className="primary" disabled={!pasteText || !editable} onClick={()=>{
          setPasteText(null);editor.commands.focus();editor.view.pasteText(pasteText);
        }}>插入到正文</button></Modal>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {link !== null && (
        <Modal title="插入链接" onClose={() => setLink(null)}>
          <form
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
            <button className="primary" type="submit">
              应用链接
            </button>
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
          </form>
        </Modal>
      )}
      {searchOpen && <div className="editor-search"><input autoFocus aria-label="查找内容" placeholder="查找内容" value={query} onChange={e=>{setQuery(e.target.value);setMessage("");}} onKeyDown={e=>{if(e.key==="Enter")nextMatch();}}/>
        <button disabled={!query} onClick={nextMatch}>下一处</button>{editable && <><input aria-label="替换为" placeholder="替换为" value={replacement} onChange={e=>setReplacement(e.target.value)}/><button disabled={!query} onClick={replaceAll}>全部替换</button></>}<span aria-live="polite">{message}</span><button aria-label="关闭查找" onClick={()=>setSearchOpen(false)}>关闭</button></div>}
      {outlineOpen && <WordOutline editor={editor} />}
      <div className="word-canvas">
        <div className="page-ruler">
          {Array.from({ length: 15 }, (_, i) => (
            <span key={i}>{i || ""}</span>
          ))}
        </div>
        <EditorContent editor={editor} />
        <div className="word-page-footer">
          <span>{state?.count} 字</span>
        </div>
      </div>
    </div>
  );
}

function WordOutline({ editor }: { editor: NonNullable<ReturnType<typeof useEditor>> }) {
  const headings = useEditorState({
    editor,
    selector: ({ editor }) => {
      const entries: { position: number; level: number; text: string }[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "heading") {
          entries.push({ position: pos, level: node.attrs.level, text: node.textContent });
        }
        return !node.isTextblock;
      });
      return entries;
    },
  });
  return <nav className="word-outline office-view-bar" aria-label="文档大纲">
    {headings.length ? headings.map(({ position, text, level }) =>
      <button key={position} type="button" onClick={() => {
        editor.commands.setTextSelection(position + 1);
        editor.view.focus();
        const heading = editor.view.nodeDOM(position);
        if (heading instanceof HTMLElement) heading.scrollIntoView({ block: "nearest" });
      }}><small>H{level}</small>{text || "无标题"}</button>
    ) : <span>为段落设置标题样式后，即可在这里跳转。</span>}
  </nav>;
}
