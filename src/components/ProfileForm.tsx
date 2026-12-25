import {useEffect,useRef} from "react";
import {api,post} from "../api";
import {avatarImage} from "../avatar";
import {mountProfile} from "./profile-editor.mjs";
export function ProfileForm({onSaved}:{onSaved:()=>Promise<void>}){
  const root=useRef<HTMLDivElement>(null),saved=useRef(onSaved);
  saved.current=onSaved;
  useEffect(()=>mountProfile(root.current!,{
    load:()=>api("/me/profile"),save:(body:unknown)=>post("/me/profile",body),
    sendCode:(body:unknown)=>post("/me/profile/email-code",body),encodeAvatar:avatarImage,onSaved:()=>saved.current(),
  }),[]);
  return <div ref={root}/>;
}
