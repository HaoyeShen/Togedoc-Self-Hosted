import * as Y from "yjs";
import { readFile, type Personal } from "../personal/store";
import { readModel } from "../desktop-office/renderer/team-model.mjs";
import { encodeFile } from "./encode";

export async function downloadDocument(doc:Y.Doc,file:Personal) {
  const content=file.type==="board"?{objects:Object.values(doc.getMap("board").toJSON())}:
    file.type==="python"?{source:doc.getText("source").toString()}:readModel(doc,file.type);
  const {bytes,mime,ext}=await encodeFile({name:file.name,type:file.type,content});
  const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:mime}));
  const link=document.createElement("a");
  link.href=url;
  const name=file.name.replace(/[\\/:*?"<>|]/g,"_");
  link.download=name.toLowerCase().endsWith("."+ext)?name:name+"."+ext;
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}
export async function downloadStored(owner:string,id:string) {
  const {file,state}=await readFile(owner,id),doc=new Y.Doc();
  try { Y.applyUpdate(doc,state);await downloadDocument(doc,file); } finally {doc.destroy();}
}
