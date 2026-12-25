// Keep focus in the editor. Blurring an inline cell would commit it before the command ran.
const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
const menuName = 'Togedoc 文字编辑';
let current;
function fieldAt(node) {
  if (!(node instanceof Element)) return null;
  const el = node.closest('input,textarea,[contenteditable],.ProseMirror,.cm-content');
  if (!el || el.disabled || el.closest('[inert]')) return null;
  if (el instanceof HTMLInputElement && !['text','password','email','tel','url','number','search'].includes(el.type)) return null;
  return el;
}
function close() { current?.panel.remove(); current = null; }
function selected(field) {
  if (field.selectionStart != null) return field.value.slice(field.selectionStart,field.selectionEnd);
  return window.getSelection()?.toString() || '';
}
function open(field,x,y) {
  close();
  field.focus({preventScroll:true});
  const panel = document.createElement('div');
  panel.className = 'togedoc-edit-menu';
  panel.setAttribute('role','menu');
  panel.setAttribute('aria-label',menuName);
  const title = document.createElement('strong');
  title.textContent = menuName;
  panel.append(title);
  const writable = !field.readOnly && field.getAttribute('contenteditable') !== 'false';
  const rich = field.matches('.ProseMirror');
  const controlled = rich || field.matches('.cm-content');
  const hasText = field.type !== 'password' && Boolean(selected(field));
  const actions = [];
  const exec = name => document.execCommand(name);
  function key(key,shiftKey=false) {
    return !field.dispatchEvent(new KeyboardEvent('keydown',{key,code:'Key'+key.toUpperCase(),bubbles:true,cancelable:true,
      metaKey:mod==='⌘',ctrlKey:mod!=='⌘',shiftKey}));
  }
  function add(label,hint,enabled,run) {
    const button=document.createElement('button');
    button.type='button'; button.tabIndex=-1; button.disabled=!enabled;
    button.setAttribute('role','menuitem'); button.setAttribute('aria-label',label);
    const shortcut=document.createElement('kbd'); shortcut.textContent=hint;
    button.append(label,shortcut); panel.append(button);
    button.addEventListener('click',async () => {
      if (!field.isConnected || document.activeElement!==field) {close();return;}
      try { await run(); if(current?.panel===panel) close(); }
      catch { title.textContent='请使用右侧快捷键'; }
    });
    if(enabled) actions.push(button);
  }
  function clipboard(op) {
    if (window.harnessDesktop?.textClipboard) return window.harnessDesktop.textClipboard(op);
    if (!exec(op)) throw Error();
  }
  add('撤销',mod+' Z',writable,()=>controlled && key('z') || exec('undo'));
  add('重做',mod+' ⇧ Z',writable,()=>controlled && key('z',true) || exec('redo'));
  add('剪切',mod+' X',writable && hasText,()=>clipboard('cut'));
  add('复制',mod+' C',hasText,()=>clipboard('copy'));
  add('粘贴纯文本',mod+' V',writable,async()=>{
    if(window.harnessDesktop?.textClipboard) return window.harnessDesktop.textClipboard('paste');
    const selection=selected(field), start=field.selectionStart, old=field.value ?? field.textContent;
    const text=await navigator.clipboard.readText();
    if(current?.panel!==panel || !field.isConnected || document.activeElement!==field ||
      selected(field)!==selection || field.selectionStart!==start || (field.value ?? field.textContent)!==old) return;
    if(!text) return;
    const data=new DataTransfer(); data.setData('text/plain',text);
    if(field.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true})))
      document.execCommand('insertText',false,text);
  });
  add('全选',mod+' A',true,()=>{
    if(typeof field.select==='function') field.select();
    else if(!controlled || !key('a')) {
      const range=document.createRange();range.selectNodeContents(field);
      const s=getSelection();s.removeAllRanges();s.addRange(range);
    }
  });
  if(rich) for(const [label,k,cmd] of [['加粗','b','bold'],['斜体','i','italic']])
    add(label,mod+' '+k.toUpperCase(),writable,()=>key(k)||exec(cmd));
  panel.addEventListener('pointerdown',e=>e.preventDefault());
  panel.addEventListener('mousedown',e=>e.preventDefault());
  panel.addEventListener('contextmenu',e=>e.preventDefault());
  (field.closest('dialog[open]') || document.body).append(panel);
  panel.style.left=Math.max(4,Math.min(x,innerWidth-panel.offsetWidth-4))+'px';
  panel.style.top=Math.max(4,Math.min(y,innerHeight-panel.offsetHeight-4))+'px';
  current={panel,actions,index:-1};
}
function show(e,field,x,y) {
  e.preventDefault(); e.stopPropagation();open(field,x,y);
}
document.addEventListener('contextmenu',e=>{
  const field=fieldAt(e.target);
  if(field)show(e,field,e.clientX,e.clientY);
},true);
document.addEventListener('keydown',e=>{
  if(!e.isTrusted || e.isComposing) return;
  const field=fieldAt(e.target);
  if(field && (e.key==='ContextMenu' || (e.shiftKey && e.key==='F10'))) {
    const r=field.getBoundingClientRect();show(e,field,r.left+12,r.top+16);return;
  }
  if(!current) return;
  const {actions,index}=current;
  if(!['Escape','ArrowDown','ArrowUp','Enter','Home','End'].includes(e.key)){close();return;}
  e.preventDefault();e.stopPropagation();
  if(e.key==='Escape')return close();
  if(e.key==='Enter'){actions[Math.max(index,0)]?.click();return;}
  const n=actions.length;
  current.index=e.key==='Home'?0:e.key==='End'?n-1:e.key==='ArrowDown'?(index+1)%n:(index<=0?n-1:index-1);
  actions.forEach((b,i)=>b.classList.toggle('highlight',i===current.index));
},true);
document.addEventListener('pointerdown',e=>{if(current && !current.panel.contains(e.target))close();},true);
document.addEventListener('focusin',e=>{if(current && !current.panel.contains(e.target))close();},true);
window.addEventListener('blur',close);
window.addEventListener('resize',close);
document.addEventListener('scroll',e=>{if(current&&!current.panel.contains(e.target))close();},true);
