export function mountProfile(root:HTMLElement,options:{
  load:()=>Promise<unknown>;save:(body:unknown)=>Promise<unknown>;sendCode:(body:unknown)=>Promise<unknown>;
  encodeAvatar:(file:File)=>Promise<string>;onSaved:()=>Promise<void>;
}):()=>void;
