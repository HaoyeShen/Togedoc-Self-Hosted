import { action, el, field, iconAction } from './ui.mjs';

const date = value => new Date(value).toLocaleString(document.documentElement.lang || 'zh-CN', {
  month:'short', day:'numeric', hour:'2-digit', minute:'2-digit',
});
function textArea(label, value = '') {
  const input = field('textarea',label,value);
  input.rows = 3;
  input.maxLength = 3000;
  input.placeholder = label;
  return input;
}
function onSubmit(input, submit) {
  input.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      submit.click();
    }
  });
}
function sidePanel(host,title) {
  const dialog = el('dialog','studio-sidepanel');
  dialog.setAttribute('aria-label',title);
  const head = el('header','discussion-head');
  const close = iconAction('close','关闭',()=> dialog.close());
  head.append(el('h2','',title),close);
  const message = el('p','discussion-status');
  message.setAttribute('role','status');
  const list = el('div','discussion-list');
  const foot = el('div','discussion-compose');
  dialog.append(head,list,message,foot);
  host.append(dialog);
  let busy = false;
  dialog.addEventListener('cancel',e=>{ if (busy) e.preventDefault(); });
  dialog.addEventListener('click',e=>{
    if (e.target !== dialog || busy) return;
    const r=dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
  });
  function run(task) {
    return async () => {
      if (busy || !dialog.open) return;
      busy = true;
      message.textContent = '';
      dialog.setAttribute('aria-busy','true');
      close.disabled = true;
      try { await task(); }
      catch (e) { message.textContent = e?.message || '保存失败'; }
      finally {
        close.disabled = false;
        dialog.removeAttribute('aria-busy');
        busy = false;
      }
    };
  }
  dialog.addEventListener('close',()=> dialog.remove(),{once:true});
  return {dialog,head,message,list,foot,run};
}

// Device-only comments stay alongside the IndexedDB file, never in the
// exported document or an agent prompt. Cloud comments use file permissions.
export function commentButton(host,file,{save,api,user,canResolve=true}) {
  let comments = file.comments || [];
  let draft = '', generation = 0;
  const button = iconAction('comment','评论与讨论',show,'comment-badge-btn');
  const count = el('span','icon-badge');
  button.append(count);
  function badge() {
    const n = comments.filter(c => !c.resolved).length;
    count.hidden = n === 0;
    count.textContent = n > 99 ? '99+' : String(n);
  }
  async function refresh() {
    if (!api) return;
    const id = ++generation;
    const items = await api('comment.list',{id:file.id});
    if (id !== generation) return;
    comments = items;
    badge();
  }
  badge();
  if (api) void refresh().catch(()=>{ /* show retry on open */ });
  async function change(type,comment,body) {
    const resolved = !comment?.resolved;
    if (api) {
      await api('comment.' + type,{ id:file.id, comment:comment?.id, body, resolved });
      // Don't invite a duplicate post when a follow-up read fails.
      try { await refresh(); return true; } catch { return false; }
    }
    let next = comments.slice();
    if (type === 'add') next.push({ id:crypto.randomUUID(), name:'我', body, created_at:Date.now(), resolved:false });
    if (type === 'remove') next = next.filter(item => item.id !== comment.id);
    if (type === 'edit' || type === 'resolve')
      next = next.map(item => item.id === comment.id ? {...item,...(type==='edit'?{body}:{resolved})} : item);
    file.comments = next;
    if (!await save(file)) { file.comments = comments; throw Error('评论尚未保存，请重试。'); }
    comments = next;
    badge();
    return true;
  }
  function show() {
    const { dialog,head,message,list,foot,run } = sidePanel(host,'评论与讨论');
    const input = textArea('评论内容',draft);
    const post = action('发表评论',run(async()=>{
      const text = input.value.trim();
      if (!text) return input.focus();
      const ok = await change('add',null,text);
      if (input.value.trim() === text) { input.value = ''; draft = ''; post.disabled = true; }
      afterChange(ok);
      list.scrollTop = list.scrollHeight;
      input.focus();
    }),'primary');
    function afterChange(ok) {
      draw();
      if (!ok) message.textContent = '已提交，请刷新评论列表。';
    }
    post.disabled = !draft.trim();
    input.addEventListener('input',()=>{ draft=input.value; post.disabled=!draft.trim(); });
    onSubmit(input,post);
    foot.append(input,el('small','','⌘ / Ctrl + Enter'),post);
    function draw() {
      list.replaceChildren();
      if (!comments.length) list.append(el('p','discussion-empty','暂无评论'));
      for (const item of comments) {
        const row = el('article','comment');
        row.classList.toggle('is-resolved',Boolean(item.resolved));
        const meta = el('div','discussion-by');
        const author = el('strong','',item.name);
        author.dataset.i18nSkip = '';
        meta.append(author,el('time','',date(item.created_at)));
        const text = el('p','discussion-body',item.body);
        text.dataset.i18nSkip = '';
        const actions = el('div','discussion-actions');
        if (canResolve) actions.append(action(item.resolved?'重新打开':'标记解决',
          run(async()=>afterChange(await change('resolve',item))),'text-button'));
        if (!api || item.user_id === user) {
          const edit = action('编辑',()=>{
            const editor = textArea('编辑评论内容',item.body);
            const update = action('保存',run(async()=>{
              if (!editor.value.trim()) return editor.focus();
              afterChange(await change('edit',item,editor.value.trim()));
            }),'text-button');
            onSubmit(editor,update);
            actions.replaceChildren(action('取消',draw,'text-button'),update);
            text.replaceWith(editor);
            editor.focus();
          },'text-button');
          edit.setAttribute('aria-label','编辑评论');
          const remove = action('删除',run(async()=>afterChange(await change('remove',item))),'text-button danger');
          remove.setAttribute('aria-label','删除评论');
          actions.append(edit,remove);
        }
        row.append(meta,text,actions);
        list.append(row);
      }
    }
    const reload = run(async()=>{ await refresh(); draw(); });
    if (api) head.insertBefore(iconAction('refresh','刷新评论',reload),head.lastElementChild);
    draw();
    dialog.showModal();
    input.focus();
    if (api) void reload();
  }
  return button;
}

export function cloudVersionsButton(host,file,{api,connection,reopen,preview}) {
  return iconAction('history','历史版本',show);
  function show() {
    const {dialog,list,message,foot,run} = sidePanel(host,'历史版本');
    const name = field('input','版本名称');
    name.maxLength=80;
    name.placeholder='版本名称';
    const add = action('保存当前版本',run(async()=>{
      if (!await connection.sync()) throw Error('仍有未保存的修改，请保存后重试。');
      await api('version.add',{id:file.id,label:name.value.trim()});
      name.value='';
      await reload();
    }),'primary');
    if (connection.writable) foot.append(name,add);
    else foot.hidden=true;
    async function reload() {
      const versions = await api('version.list',{id:file.id});
      list.replaceChildren();
      if (!versions.length) list.append(el('p','discussion-empty','暂无历史版本'));
      for (const version of versions) {
        const row=el('article','comment');
        const title=el('strong','',version.label);
        title.dataset.i18nSkip='';
        row.append(title,el('time','',date(version.created_at)));
        const actions=el('div','discussion-actions');
        actions.append(action('预览',run(async()=>{
          const result=await api('version.read',{id:file.id,version:version.id});
          if (!dialog.open) return;
          preview(dialog,version.label,result.preview);
        }),'text-button'));
        if (connection.writable) actions.append(action('恢复版本',()=>{
          const warning=el('p','discussion-body','当前内容会自动备份，在线成员需要重新载入文档。');
          const restore=action('确认恢复',run(async()=>{
            if (!connection.writable) throw Error('文档权限已变更');
            await connection.restore(version.id);
            dialog.close();
            await reopen();
          }),'text-button danger');
          const cancel=action('取消',run(reload),'text-button');
          actions.replaceChildren(cancel,restore);
          row.insertBefore(warning,actions);
          cancel.focus();
        },'text-button'));
        row.append(actions);
        list.append(row);
      }
    }
    dialog.showModal();
    message.textContent='正在载入…';
    void run(reload)();
  }
}
