import { uuidv4 } from "lib0/random";
import { useEffect, useRef, useState } from "react";
import { Modal } from "../components/UI";
import { documentTypes, type FileItem } from "../types";
import { post, typeLabel } from "../api";
import { createPersonal, syncFile, labels, type Mode, type Kind } from "../personal/store";
import { AgentSettings } from "./AgentSettings";
import { loadSettings, sessionKey } from "./settings";
import type { GeneratedDraft } from "./request";
import type { generatedFile } from "./generation.mjs";

export function GenerateFile({owner,team,parent,canCollaborate,initialType="word",initialMode="local",initialPrompt="",preset,onCreated,onClose}:{
  owner:string;team:string;parent:string|null;canCollaborate:boolean;initialType?:Kind;initialMode?:Mode;initialPrompt?:string;preset?:GeneratedDraft;
  onCreated:(file:FileItem,warning?:string)=>void;onClose:()=>void;
}) {
  const [kind,setKind]=useState(preset?.kind || initialType),[mode,setMode]=useState<Mode>(initialMode==="collab"&&!canCollaborate?"local":initialMode);
  const [prompt,setPrompt]=useState(initialPrompt),[settings,setSettings]=useState(()=>loadSettings(owner));
  const [configure,setConfigure]=useState(!preset && !sessionKey(owner,settings.endpoint));
  const [busy,setBusy]=useState<"model"|"saving"|null>(null),[error,setError]=useState("");
  const running=useRef<AbortController|null>(null);
  const ready=useRef<{key:string;id:string;file:ReturnType<typeof generatedFile>}|null>(null);
  const [creationId]=useState(uuidv4);
  useEffect(()=>()=>{running.current?.abort();},[]);
  function close(){if(busy==="saving")return; running.current?.abort();onClose();}
  async function submit(){
    if(running.current || (!preset && !prompt.trim()))return;
    const key=sessionKey(owner,settings.endpoint);
    if(!key && !preset){setConfigure(true);return;}
    const controller=new AbortController();
    running.current=controller;setError("");setBusy("model");
    const timer=setTimeout(()=>controller.abort("timeout"),120000);
    try{
      const [{ completion }, { generatedFile, initializeGenerated, shapes }] = await Promise.all([
        import("./request"), import("./generation.mjs"),
      ]);
      controller.signal.throwIfAborted();
      const fingerprint=JSON.stringify([settings.endpoint,settings.model,kind,prompt]);
      if(!preset && ready.current?.key!==fingerprint){
        const output=await completion(settings,key,[{role:"system",content:"你为 Togedoc 生成可编辑的新文件。按用户要求填入实际内容，仅返回一个符合下列结构的 JSON 对象。不要提供下载链接。结构："+shapes[kind]},{role:"user",content:prompt.trim()}],controller.signal);
        controller.signal.throwIfAborted();
        ready.current={key:fingerprint,id:uuidv4(),file:generatedFile(kind,output)};
      }
      const draft=preset?.file ?? ready.current!.file;
      clearTimeout(timer);
      setBusy("saving");
      let warning:string|undefined;
      const file=mode==="collab" ? await post<FileItem>("/files",{teamId:team,parentId:parent,name:draft.name,type:kind,initialContent:draft.content,creationId:preset?creationId:ready.current!.id}) :
        await createPersonal(owner,team,kind,draft.name,mode,parent,false,doc=>initializeGenerated(doc,kind,draft.content));
      if(mode==="cloud"){ try { await syncFile(owner,file.id); } catch { warning="文件已保存到本机，云端副本尚未同步，可在编辑器中重试。"; } }
      if(!controller.signal.aborted)onCreated(file,warning);
    }catch(e){if(!controller.signal.aborted || controller.signal.reason==="timeout")setError(controller.signal.aborted?"模型响应超时，请重试。":(e as Error).message);}
    finally{clearTimeout(timer); running.current=null;setBusy(null);}
  }
  return <Modal title="Agent 生成文件" onClose={close}>{configure?<AgentSettings owner={owner} settings={settings} onReady={next=>{setSettings(next);setConfigure(!sessionKey(owner,next.endpoint));}}/>:
    <form className="form" onSubmit={e=>{e.preventDefault();void submit();}}>
      {preset?<p><strong>{preset.file.name}</strong> · {typeLabel[kind]}</p>:<label>文件类型<select value={kind} disabled={!!busy} onChange={e=>setKind(e.target.value as Kind)}>{documentTypes.map(t=><option key={t} value={t}>{typeLabel[t]}</option>)}</select></label>}
      <label>保存位置<select value={mode} disabled={!!busy} onChange={e=>setMode(e.target.value as Mode)}>{(["local","cloud","collab"] as const).map(m=><option key={m} value={m} disabled={m==="collab"&&!canCollaborate}>{labels[m]}</option>)}</select></label>
      {!preset&&<><label>生成要求<textarea rows={4} maxLength={12000} value={prompt} onChange={e=>setPrompt(e.target.value)} disabled={!!busy} required/></label>
      <button type="button" className="text-button" disabled={!!busy} onClick={()=>setConfigure(true)}>模型设置 · {settings.model}</button></>}
      {error&&<p role="alert" className="form-error">{error}</p>}
      <button className="primary full" disabled={!!busy||(!preset&&!prompt.trim())}>{busy==="model"?"正在生成…":busy==="saving"?"正在保存…":preset?"保存并打开":"生成并打开"}</button>
    </form>}
  </Modal>;
}
