import { FilePenLine, PanelsTopLeft, Bot, FilePlus2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import type { GeneratedDraft } from "../agent/request";
import { GenerateFile } from "../agent/GenerateFile";
import type { Mode } from "../personal/store";
import { lazy, Suspense, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Doc } from "yjs";
import { loaders } from "./components";
import type { OfficeKind } from "../desktop-office/mount.mjs";
import type { FileType } from "../types";

const DocumentAgent = lazy(loaders.agent);

function supported(type: FileType): type is OfficeKind {
  return type === "word" || type === "sheet" || type === "slide" || type === "mind";
}

type Props = { team:string;parent:string|null;canCollaborate:boolean;mode:Mode;owner: string; type: FileType; doc: Doc; editable: boolean; name: string; notify: (message: string) => void; children: ReactNode };

export function OfficeTools({ team,parent,canCollaborate,mode,owner, type, doc, editable, name, notify, children }: Props) {
  const navigate=useNavigate();
  const [generate,setGenerate]=useState<{prompt:string;draft?:GeneratedDraft}|null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [draft, setDraft] = useState<{ text: string } | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef({ name, notify });
  latest.current = { name, notify };
  useLayoutEffect(() => {
    if (!advanced || !editable || !host.current || !supported(type)) return;
    const target = host.current;
    let active = true;
    let dispose: (() => void) | undefined;
    void loaders.officeTools().then(({ mountOffice }) => {
      if (active) dispose = mountOffice(target, doc, type, () => latest.current.name, message => latest.current.notify(message), text => setDraft({text}));
    }).catch(error => {
      if (!active) return;
      target.replaceChildren();
      setAdvanced(false);
      latest.current.notify("桌面工具打开失败：" + (error instanceof Error ? error.message : String(error)));
    });
    return () => { active = false; dispose?.(); };
  }, [type, doc, editable, advanced]);
  if(type==="folder" || !team)return children;
  const generator=generate && <GenerateFile initialPrompt={generate.prompt} preset={generate.draft} owner={owner} team={team} parent={parent} canCollaborate={canCollaborate} initialType={type} initialMode={mode}
    onClose={()=>setGenerate(null)} onCreated={(file,warning)=>{setGenerate(null);if(warning)notify(warning);navigate("/file/"+file.id);}}/>;
  const createButton=<button type="button" className="agent-launch editor-symbol" aria-label="Agent 生成文件" data-tip="用 Agent 生成新文件" onClick={()=>setGenerate({prompt:""})}><FilePlus2 aria-hidden="true" /></button>;
  if(!supported(type) || !editable)return <div className="office-tools-layout"><div className="office-mode-switch">{createButton}</div><div className="office-standard">{children}</div>{generator}</div>;
  return <div className="office-tools-layout">
    <div className="office-mode-switch" role="group" aria-label="编辑工具">
      <div className="mode-options">
        <button type="button" className="editor-symbol" aria-label="标准编辑" data-tip="使用标准编辑工具" aria-pressed={!advanced} onClick={() => setAdvanced(false)}><FilePenLine aria-hidden="true" /></button>
        <button type="button" className="editor-symbol" aria-label="桌面工具" data-tip="使用完整的桌面工具" aria-pressed={advanced} onClick={() => setAdvanced(true)}><PanelsTopLeft aria-hidden="true" /></button>
      </div>
      <button type="button" className="agent-launch editor-symbol" aria-label="文档 Agent" data-tip={draft ? "收起文档 Agent" : "打开文档 Agent"} aria-expanded={!!draft} onClick={() => setDraft(draft ? null : {text:""})}><Bot aria-hidden="true" /></button>{createButton}
    </div>
    {generator}
    <div className="office-with-agent">
    {advanced ? <div className="desktop-office"><div className="office-editor-body" ref={host} /></div> : <div className="office-standard">{children}</div>}
    {draft && <Suspense fallback={<div role="status">正在打开 Agent…</div>}>
      <DocumentAgent key={owner} owner={owner} doc={doc} type={type} name={name} draft={draft} onGenerate={(prompt,draft)=>setGenerate({prompt,draft})} close={() => setDraft(null)} />
    </Suspense>}
    </div>
  </div>;
}
