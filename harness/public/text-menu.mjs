import { dismissSurface, showCommands } from './studio-controls.mjs';

// Keep focus in the editor. Blurring an inline cell would commit it before the command ran.
const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
const menuName = 'Togedoc 文字编辑';
function fieldAt(node) {
  if (!(node instanceof Element)) return null;
  const el = node.closest('input,textarea,[contenteditable],.ProseMirror,.cm-content');
  if (!el || el.disabled || el.closest('[inert]')) return null;
  if (el instanceof HTMLInputElement && !['text','password','email','tel','url','number','search'].includes(el.type)) return null;
  return el;
}
function selected(field) {
  if (field.selectionStart != null) return field.value.slice(field.selectionStart,field.selectionEnd);
  return window.getSelection()?.toString() || '';
}
function open(field,x,y) {
  dismissSurface();
  field.focus({preventScroll:true});
  let menu;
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
    const icon = ['undo','redo','cut','copy','paste','select','bold','italic'][actions.length];
    const section = [1,1,2,2,2,3,4,4][actions.length];
    actions.push({label,hint,icon,section,disabled:!enabled,run});
  }
  async function clipboard(op) {
    if (window.harnessDesktop?.textClipboard) return window.harnessDesktop.textClipboard(op);
    const text = selected(field);
    if (text && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        if (op === 'cut') {
          if (!exec('delete') && !exec('cut')) throw Error();
        }
        return;
      } catch { /* Fall back to execCommand when clipboard permission is denied. */ }
    }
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
    if(!menu.panel.isConnected || !field.isConnected || document.activeElement!==field ||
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
  // Let cells add workbook actions without committing unfinished input.
  field.dispatchEvent(new CustomEvent('togedoc:edit-actions',{bubbles:true,detail:{items:actions}}));
  menu = showCommands(field,{x,y},actions,{name:menuName,text:true});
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
},true);
