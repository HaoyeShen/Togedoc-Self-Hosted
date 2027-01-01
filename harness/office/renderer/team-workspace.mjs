import { installCloseGuard } from './close-guard.mjs';
import { mountStudio } from './studio/studio-motion.ts';
import { commentButton, cloudVersionsButton } from './discussion.mjs';
import { editorActionBar } from './editor-actions.mjs';
import { libraryControls, sortedFiles, libraryLayout } from './library-controls.mjs';
import { mountProfile } from './profile-editor.mjs';
import { avatarImage } from './avatar.mjs';
import { contextActions } from './context-actions.mjs';
import { Editor } from '@tiptap/core';
import { wordExtensions } from '../word-schema.mjs';
import { blankContent, formats } from '../model.mjs';
import { el, action, field, selectOptions } from './ui.mjs';
import { readModel, writeModel } from './team-model.mjs';
import { snapshot, applyOperations } from './agent-edits.mjs';
import { listCopies } from './team-cache.mjs';
import { openSync, syncCopy } from './team-sync.mjs';

const sessionKey = 'togedoc-harness-community-session';
const kinds = Object.keys(formats);
function select(label, items, value) {
  const s = field('select', label);
  selectOptions(s, items, value ?? items[0]?.[0]);
  return s;
}
function entry(label, type = 'text', limit = 120) {
  const control = field('input', label);
  control.type = type;
  control.maxLength = limit;
  control.required = true;
  const wrap = el('label', 'team-field', label);
  wrap.append(control);
  return { wrap, control };
}
function viewer(body, file) {
  let word;
  const paint = () => {
    word?.destroy();
    body.replaceChildren();
    const page = el('article', 'team-preview');
    body.append(page);
    if (file.type === 'word') {
      word = new Editor({
        element: page,
        editable: false,
        injectCSS: false,
        extensions: wordExtensions,
        content: file.content,
      });
      return;
    }
    if (file.type === 'slide')
      for (const slide of file.content.slides) {
        page.append(
          el('h2', '', slide.title || '无标题幻灯片'),
          el('p', '', slide.subtitle),
          el('p', '', slide.notes),
        );
        if (slide.image?.startsWith('data:image/')) {
          const img = el('img');
          img.src = slide.image;
          page.append(img);
        }
      }
    if (file.type === 'sheet')
      for (const sheet of [file.content, ...(file.content.extraSheets || [])]) {
        page.append(el('h2', '', sheet.name));
        const table = el('table');
        for (const [cell, v] of Object.entries(sheet.cells)) {
          const row = el('tr');
          row.append(el('th', '', cell), el('td', '', v));
          table.append(row);
        }
        page.append(table);
      }
    if (file.type === 'board') {
      const items = file.content.objects || [];
      page.append(el('h2','', '白板 · ' + items.length));
      const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
      const extent = [0,0,500,320];
      for (const item of items) {
        const obj=document.createElementNS(svg.namespaceURI, item.kind==='text'?'text':'polyline');
        const color=/^#[\da-f]{6}$/i.test(item.color)?item.color:'#2563eb';
        if (item.kind==='text') {
          obj.setAttribute('x',item.x);
          obj.setAttribute('y',item.y);
          obj.setAttribute('font-size',item.size);
          for (const [index,line] of item.text.split('\n').entries()) {
            const row=document.createElementNS(svg.namespaceURI,'tspan');
            row.textContent=line;
            row.setAttribute('x',item.x);
            row.setAttribute('dy',index ? item.size*1.35 : 0);
            obj.append(row);
          }
          obj.setAttribute('fill',color);
        } else {
          const pts=item.points.length===1 ? [item.points[0],item.points[0]] : item.points;
          obj.setAttribute('transform','translate('+item.x+' '+item.y+')');
          obj.setAttribute('points',pts.join(' '));
          obj.setAttribute('stroke-linecap','round');
          obj.setAttribute('stroke-linejoin','round');
          obj.setAttribute('stroke',color);
          obj.setAttribute('stroke-width',item.size);
          obj.setAttribute('fill','none');
        }
        svg.append(obj);
      }
      page.append(svg);
      const box=svg.getBBox();
      if (box.width||box.height) extent.splice(0,4,box.x-12,box.y-12,box.width+24,box.height+24);
      svg.setAttribute('viewBox',extent.join(' '));
    }
    if (file.type === 'python') page.append(el('pre', 'python-preview', file.content.source));
    if (file.type === 'mind') {
      const list = el('ul');
      for (const node of file.content.nodes) {
        const parent = file.content.nodes.find((n) => n.id === node.parent);
        list.append(el('li', '', (parent ? parent.label + ' › ' : '') + node.label));
      }
      page.append(list);
    }
  };
  paint();
  return {
    refresh: paint,
    destroy() {
      word?.destroy();
    },
  };
}

export function teamWorkspace({ root, editors, saveLocal, exportOffice, loadEditor, localFiles, openLocal, icon, toast, back, localCopy, onTeamDocument, draftPrompt, openGenerate }) {
  let token = localStorage.getItem(sessionKey) || sessionStorage.getItem(sessionKey),
    profile,
    team,
    importing,
    active,
    version = 0,
    visible = false;
  let libraryScope = 'all',
    query = '',
    filterLibrary,
    modal;
  const roleNames = { owner: '所有者', admin: '管理员', editor: '可编辑', viewer: '仅查看' };
  const fileSearch = document.getElementById('file-search');
  const workspaceTitle = document.getElementById('workspace-title');
  let previousSearch = '';
  let actions = Promise.resolve(),
    background = false,
    creating;
  const body = el('div', 'team-content'),
    message = el('div', 'team-message');
  message.setAttribute('role', 'status');
  root.append(body, message);
  const sidebarUsage = document.getElementById('sidebar-cloud-storage');
  function paintUsage(node, data) {
    node.replaceChildren();
    const usage = data?.storage;
    const header = el('div');
    header.append(el('strong','','我的云存储'));
    node.append(header);
    if (usage?.limitBytes > 0) {
      const ratio = 100 * usage.usedBytes / usage.limitBytes;
      header.append(el('span','',Number(ratio.toFixed(1)) + '%'));
      const bar = el('progress');
      bar.max = 100; bar.value = Math.min(ratio,100);
      bar.setAttribute('aria-label','云存储使用进度');
      node.append(bar);
    }
    node.append(el('span','',usage ? '已用 ' + usage.usedLabel + ' / ' + usage.limitLabel :
      (data?.storageLimitLabel ? '上限 ' + data.storageLimitLabel + ' · ' : '') + '用量暂未获取'));
  }
  let accountRequest;
  function getAccount() {
    const captured = token;
    if (accountRequest?.token === captured) return accountRequest.promise;
    const promise = client(captured)('me').finally(() => { if (accountRequest?.promise === promise) accountRequest = null; });
    accountRequest = {token: captured, promise};
    return promise;
  }
  let fetchingUsage = false;
  async function refreshUsage() {
    if (!token || fetchingUsage || document.hidden) return;
    const captured = token;
    fetchingUsage = true;
    try {
      const data = await getAccount();
      if (captured !== token) return;
      sidebarUsage.hidden = false;
      paintUsage(sidebarUsage,data);
      const meter = root.querySelector('.cloud-storage');
      if (meter) paintUsage(meter,data);
    } catch { /* Retain the latest snapshot while offline. */ }
    finally { fetchingUsage = false; }
  }
  setInterval(refreshUsage,60000);
  document.addEventListener('visibilitychange',refreshUsage);
  void refreshUsage();
  function forgetLogin(oldToken) {
    if (localStorage.getItem(sessionKey) === oldToken) localStorage.removeItem(sessionKey);
    sessionStorage.removeItem(sessionKey);
    if (token !== oldToken) return;
    if (active) onTeamDocument(null);
    sidebarUsage.hidden = true; sidebarUsage.replaceChildren();
    token = null;
    profile = null;
    team = null;
    query = '';
    libraryScope = 'all';
    creating = undefined;
  }
  function client(captured = token, origin = profile?.origin) {
    return async (action, values = {}, signal) => {
      const r = await fetch('/api/team', {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json', ...(captured && { 'X-Harness-Session': captured }) },
        body: JSON.stringify({ action, ...values, origin }),
      });
      const data = await r.json();
      if (!r.ok) {
        if (r.status === 401 && captured && token === captured && action !== 'login' && action !== 'register') {
          forgetLogin(captured);
          if (visible && !active) { ++version; login(); }
        }
        throw Object.assign(Error(data.message || '请求失败'), {status:r.status});
      }
      return data;
    };
  }
  function report(error) {
    if (visible) message.textContent = error?.message || String(error);
    else toast(error?.message || String(error));
  }
  function run(task) {
    return (event) => {
      const control = event?.currentTarget;
      if (control?.disabled) return;
      if (control) control.disabled = true;
      actions = actions.then(async () => {
        if (control && !control.isConnected) return;
        message.textContent = '';
        try {
          await task();
        } catch (e) {
          report(e);
        } finally {
          if (control) control.disabled = false;
        }
      });
      return actions;
    };
  }
  const button = (label, fn, style) => action(label, run(fn), style || 'office-button');
  const mark = (name, cls = '') => icon(el('span', cls), name);
  function tool(label, fn, name, style = 'team-button') {
    const control = button(label, fn, style);
    control.prepend(mark(name));
    control.title = label;
    control.setAttribute('aria-label', label);
    return control;
  }
  const glassAssets = {
    word: '/assets/icon-word.jpg',
    sheet: '/assets/icon-sheet.jpg',
    slide: '/assets/icon-slide.jpg',
    mind: '/assets/icon-mind.jpg',
    board: '/assets/icon-board.jpg',
    python: '/assets/icon-python.jpg',
    folder: '/assets/icon-folder.jpg',
  };
  function formatMark(kind) {
    const badge = el('span', 'team-format file-icon-glass ' + kind);
    const src = glassAssets[kind];
    if (src) {
      const img = el('img', 'file-icon-img');
      img.srcset = src.replace('/assets/', '/assets/optimized/').replace('.jpg', '.webp') + ' 1x';
      img.src = src;
      img.alt = '';
      img.setAttribute('aria-hidden', 'true');
      img.loading = 'lazy';
      badge.append(img);
    } else {
      badge.append(mark(formats[kind].icon));
    }
    return badge;
  }
  function avatar(name, source) {
    const tile = el('span', 'team-avatar', Array.from(name.trim() || '我')[0].toUpperCase());
    if (source?.startsWith('data:image/jpeg;base64,')) {
      const image = el('img');
      image.src = source; image.alt = '';
      image.style.cssText = 'width:100%;height:100%;border-radius:inherit;object-fit:cover';
      tile.replaceChildren(image);
    }
    const palette = ['fern', 'blue', 'clay', 'plum'];
    tile.dataset.tint = palette[Array.from(name).reduce((sum, c) => sum + c.codePointAt(0), 0) % palette.length];
    tile.setAttribute('aria-hidden', 'true');
    return tile;
  }
  function section(title, style = '') {
    const card = el('section', 'team-card ' + style);
    card.append(el('h2', '', title));
    return card;
  }
  const headerSlot = document.getElementById('editor-header-slot');
  let releaseTeamScene;
  function resetPane() {
    releaseTeamScene?.();
    releaseTeamScene = undefined;
    if (headerSlot.querySelector('.team-document-head')) {
      headerSlot.replaceChildren();
      headerSlot.hidden = true;
    }
    if (modal) {
      modal.close();
      modal.remove();
      modal = undefined;
    }
    filterLibrary = undefined;
    fileSearch.closest('label').hidden = visible;
    root.classList.remove('team-editing');
    root.scrollTop = 0;
    body.replaceChildren();
    message.textContent = '';
  }
  function route(label, callback, account = false, logout) {
    const bar = el('div', 'team-route');
    bar.append(tool(label, callback, 'arrow-left', 'team-back'));
    if (account) {
      const identity = el('div', 'team-account');
      identity.title = profile.user.email;
      const site = el('span', 'team-current-server', new URL(profile.origin).host);
      site.title = profile.origin;
      site.dataset.i18nSkip = '';
      identity.append(site);
      identity.append(avatar(profile.user.name, profile.user.avatar), el('span', 'team-account-name', profile.user.name));
      identity.append(button('编辑个人资料',editProfile,'team-signout'));
      if (logout) identity.append(button('退出账号', logout, 'team-signout'));
      bar.append(identity);
    }
    body.append(bar);
  }
  function editProfile() {
    const dialog=el('dialog','team-dialog'), content=el('div','team-compose');
    modal=dialog;dialog.setAttribute('aria-label','编辑个人资料');
    const head=el('div','team-dialog-head');
    head.append(el('h2','','编辑个人资料'),action('关闭',()=>dialog.close()));
    const fields=el('div');content.append(head,fields);dialog.append(content);body.append(dialog);
    const request=client();
    const dispose=mountProfile(fields,{
      load:()=>request('profile-get'),save:fields=>request('profile-save',{fields}),
      sendCode:fields=>request('profile-code',{fields}),encodeAvatar:avatarImage,
      onSaved:async user=>{profile.user=user;dialog.close();await home();toast('个人资料已保存');},
    });
    dialog.addEventListener('close',()=>{dispose();dialog.remove();if(modal===dialog)modal=undefined;},{once:true});
    dialog.showModal();
  }
  function paperArt() {
    const art = el('div', 'team-art');
    art.setAttribute('aria-hidden', 'true');
    const back = el('div', 'team-art-sheet');
    const bars = el('span', 'team-art-bars');
    bars.append(el('i'), el('i'), el('i'), el('i'));
    back.append(mark('table'), bars);
    const front = el('div', 'team-art-page');
    front.append(mark('file-text'), el('b'), el('i'), el('i'), el('i'));
    const pointer = el('span', 'team-art-cursor');
    art.append(el('i', 'team-art-orbit'), back, front, pointer);
    return art;
  }
  function hero(title, subtitle, ...controls) {
    const banner = el('header', 'team-hero workspace-hero');
    const bg = el('img', 'workspace-hero-bg');
    bg.srcset = '/assets/optimized/workspace-hero.webp 1x';
    bg.src = '/assets/workspace-hero.jpg';
    bg.alt = '';
    bg.setAttribute('aria-hidden', 'true');
    const veil = el('div', 'workspace-hero-veil');
    veil.setAttribute('aria-hidden', 'true');
    const copy = el('div', 'team-hero-copy workspace-hero-content');
    const heading = el('h1','',title);
    heading.dataset.i18nSkip = '';
    copy.append(heading);
    if (subtitle) copy.append(el('p', '', subtitle));
    if (controls.length) {
      const items = el('div', 'team-hero-actions workspace-hero-actions');
      items.append(...controls);
      copy.append(items);
    }
    const scene = el('div','studio-scene');
    scene.setAttribute('aria-hidden','true');
    banner.append(bg,scene,veil,copy);
    body.append(banner);
    releaseTeamScene = mountStudio(scene);
  }
  async function login(register = false, policy) {
    const turn = ++version;
    if (policy) return renderLogin(register, policy);
    resetPane();
    route('返回本地文件', back);
    workspaceTitle.textContent = '团队与云文档';
    const status = el('p', 'team-empty', '正在读取服务器设置…');
    body.append(status);
    let info;
    try {
      info = await client(null)('server.info');
      if (!visible || turn !== version) return;
      if (!info.origin) return selectServer(info);
      status.textContent = '正在连接 ' + info.origin;
      const settings = await client(null, info.origin)('policy');
      if (visible && turn === version) renderLogin(register, settings);
    } catch (error) {
      if (!visible || turn !== version) return;
      selectServer(info || {});
      report(error);
    }
  }

  function selectServer(info) {
    ++version;
    resetPane();
    route('返回本地文件', back);
    const panel = el('div', 'team-auth-panel');
    const intro = el('div', 'team-auth-intro');
    const artwork = el('figure', 'auth-visual-frame');
    const image = el('img');
    image.src = '/assets/optimized/workspace-hero.webp';
    image.alt = '';
    artwork.append(image);
    intro.append(el('span', 'team-auth-kicker', 'Togedoc'), el('h1', '', '组织服务器'),
      el('p', '', info.locked ? '此设备的服务器由组织管理员指定。' : '输入管理员提供的 HTTPS 地址。本机测试可以使用 HTTP。'), artwork);
    const form = el('form', 'team-auth');
    const address = entry('服务器地址', 'url', 2048);
    address.control.placeholder = 'https://docs.example.org';
    address.control.value = info.origin || '';
    address.control.readOnly = !!info.locked;
    address.control.spellcheck = false;
    address.control.autocomplete = 'off';
    const connect = el('button', 'team-button team-primary', '连接服务器');
    connect.type = 'submit';
    form.append(el('h2', '', '连接组织工作台'), address.wrap, connect);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const start = version;
      void run(async () => {
        connect.textContent = '连接中…';
        try {
          const result = info.locked ? await client(null, info.origin)('policy') :
            await client(null)('server.connect', { address: address.control.value.trim() });
          if (visible && version === start) await login(false, result);
        } finally {
          connect.textContent = '连接服务器';
        }
      })({ currentTarget: connect });
    });
    if (info.origin && !info.locked) {
      form.append(button('忘记此服务器', async () => {
        await client(null)('server.clear');
        address.control.value = '';
        selectServer({ origin: '', locked: false });
      }, 'team-text-button'));
    }
    panel.append(intro, form);
    body.append(panel);
    address.control.focus();
  }

  function renderLogin(register, policy) {
    resetPane();
    workspaceTitle.textContent = '团队与云文档';
    route('返回本地文件', back);
    const panel = el('div', 'team-auth-panel');
    const intro = el('div', 'team-auth-intro');
    const kicker = el('span', 'team-auth-kicker', policy.organization || 'Togedoc');
    kicker.dataset.i18nSkip = '';
    const frame = el('figure', 'auth-visual-frame');
    const artImg = el('img');
    artImg.srcset = '/assets/optimized/workspace-hero.webp 1x';
    artImg.src = '/assets/workspace-hero.jpg';
    artImg.alt = '';
    artImg.setAttribute('aria-hidden', 'true');
    frame.append(artImg);
    intro.append(
      kicker,
      el('h1', '', '团队与云文档'),
      el('p', '', '登录账号即可在桌面端与网页版之间实时协作、同步个人云文档并管理团队空间。'),
      frame,
    );
    const form = el('form', 'team-auth');
    const request = client(null, policy.origin);
    const site = el('div', 'team-server-row');
    const server = el('span', 'team-server', policy.origin);
    server.dataset.i18nSkip = '';
    site.append(server);
    if (!policy.locked) site.append(button('切换服务器', () => selectServer(policy), 'team-text-button'));
    form.append(el('h2', '', register ? '创建 Togedoc 账号' : '登录 Togedoc'));
    form.append(site);
    if (importing) form.append(el('p', '', '登录后可选择「' + importing.name + '」的上传位置。'));
    const email = entry('邮箱', 'email'),
      password = entry('密码', 'password', 128),
      name = entry('显示名称', 'text', 32),
      invite = entry('注册邀请码', 'text', 48);
    email.control.autocomplete = 'username';
    password.control.autocomplete = register ? 'new-password' : 'current-password';
    const picture = el('input');
    picture.type = 'file';
    picture.accept = 'image/jpeg,image/png,image/webp';
    if (register) {
      const label = el('label', '', '头像（选填）');
      label.append(picture);
      form.append(name.wrap, label);
    }
    form.append(email.wrap, password.wrap);
    if (register && policy.inviteOnly) form.append(invite.wrap);
    const purpose = register
      ? (policy.registrationClosed ? '' : policy.emailCaptcha ? 'email' : policy.localCaptcha ? 'signup' : '')
      : (policy.localCaptcha ? 'login' : '');
    const answer = entry('人机验证', 'text', 6);
    Object.assign(answer.control, { inputMode: 'numeric', pattern: '[0-9]{6}', autocomplete: 'off', required: purpose !== 'email' });
    const verification = el('div', 'team-verification');
    const image = el('img');
    image.alt = '六位数字验证码';
    const audio = el('audio');
    audio.controls = true;
    audio.hidden = true;
    let challenge = '';
    async function refreshChallenge() {
      if (!purpose || !verification.isConnected) return;
      challenge = '';
      answer.control.value = '';
      image.removeAttribute('src');
      audio.hidden = true;
      audio.removeAttribute('src');
      const next = await request('human', { purpose });
      if (!verification.isConnected) return;
      image.src = next.image;
      challenge = next.id;
    }
    function verificationValues() {
      if (!purpose) return {};
      if (!challenge || !/^[0-9]{6}$/.test(answer.control.value)) throw Error('请输入图中的六位数字。');
      return { challenge, answer: answer.control.value };
    }
    if (purpose) {
      const tools = el('div', 'team-server-row');
      tools.append(button('换一张', refreshChallenge, 'team-text-button'),
        button('听验证码', async () => {
          const result = await request('human.audio', { challenge });
          audio.src = result.audio;
          audio.hidden = false;
          await audio.play().catch(() => {});
        }, 'team-text-button'));
      verification.append(image, tools, audio, answer.wrap);
      form.append(verification);
    }
    const code = entry('邮箱验证码','text',6);
    if (register && policy.emailVerification) {
      Object.assign(code.control,{inputMode:'numeric',pattern:'[0-9]{6}',autoComplete:'one-time-code'});
      const result = el('span');
      result.setAttribute('role','status');
      const send = action('发送验证码', async () => {
        if (!email.control.reportValidity()) return;
        send.disabled = true;
        try {
          await request('email-code', { email: email.control.value.trim(), inviteCode: invite.control.value,
            ...verificationValues() });
          result.textContent = '验证码已发送，10 分钟内有效。';
        } catch (e) { result.textContent = e.message; await refreshChallenge().catch(report); }
        finally { send.disabled = false; }
      });
      send.disabled = !!policy.registrationClosed;
      form.append(code.wrap,send,result);
    }
    const submit = el('button', 'team-button team-primary', register ? '注册并登录' : '登录');
    submit.type = 'submit';
    const swap = button(register ? '已有账号，去登录' : '注册账号', async () => {
      await login(!register, await request('policy'));
    });
    async function finishLogin(result,start) {
      if (!visible || version !== start) {
        await client(result.session, result.origin)('logout');
        return;
      }
      token = result.session;
      if (result.remembered) {
        localStorage.setItem(sessionKey, token);
        sessionStorage.removeItem(sessionKey);
      } else {
        localStorage.removeItem(sessionKey);
        sessionStorage.setItem(sessionKey, token);
        toast('已登录，但此设备未能持久保存登录状态。');
      }
      profile = result;
      team = profile.teams[0]?.id;
      await home();
    }
    const oauth = el('div', 'team-github');
    function showGitHub(settings) {
      const desktop = settings.githubDesktop;
      if (!desktop) return;
      const bound = !!settings.githubBound;
      function browserLink(label, method) {
        const link = el('a','team-button',label);
        const url = new URL(desktop.url);
        if (method) url.searchParams.set('method',method);
        link.href=url.href;
        link.target='_blank';
        link.rel='noopener noreferrer';
        link.addEventListener('click',()=>{ handoff.hidden=false; code.control.focus(); });
        return link;
      }
      const handoff = el('div');
      handoff.hidden = true;
      const code = entry('浏览器显示的一次性登录码','text',20);
      code.control.required = false;
      code.control.autocomplete = 'off';
      code.control.spellcheck = false;
      const exchange = button(bound ? '完成登录' : '完成 GitHub 登录',async () => {
        const start = version;
        const result = await request('github-exchange',{code:code.control.value.trim(),verifier:desktop.verifier});
        code.control.value = '';
        await finishLogin(result,start);
      },'team-button team-primary');
      code.control.addEventListener('keydown',event=>{
        if (event.key==='Enter') { event.preventDefault(); exchange.click(); }
      });
      handoff.append(code.wrap,exchange);
      if (bound || settings.githubOnly) {
        form.replaceChildren(form.querySelector('h2'), site, oauth, swap);
        if (register && settings.registrationClosed) {
          oauth.append(el('p','','目前已暂停注册。'));
          return;
        }
        if (bound) oauth.append(browserLink(register ? '用邮箱和密码注册' : '用邮箱和密码登录',register ? 'signup' : 'login'));
      }
      oauth.append(browserLink(register ? '使用 GitHub 注册' : '使用 GitHub 登录',bound ? 'github' : ''),handoff);
    }
    if (register && policy.registrationClosed) {
      submit.disabled = true;
      form.append(el('p', '', '目前已暂停注册。'));
    }
    swap.className = 'team-text-button';
    form.append(submit, oauth, swap);
    showGitHub(policy);
    if ((policy.githubOnly || policy.githubBound) && !policy.githubDesktop) {
      form.replaceChildren(form.querySelector('h2'), site, el('p', '', '该站点尚未配置 GitHub 登录。'));
    }
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!submit.isConnected) return;
      const start = version;
      void run(async () => {
        try {
          const result = await request(register ? 'register' : 'login', {
            email: email.control.value,
            password: password.control.value,
            name: name.control.value,
            avatar: register ? await avatarImage(picture.files[0]) : undefined,
            inviteCode: invite.control.value,
            emailCode: code.control.value,
            ...(purpose !== 'email' && verificationValues()),
          });
          password.control.value = '';
          await finishLogin(result, start);
        } catch (error) {
          if (purpose && purpose !== 'email') await refreshChallenge().catch(report);
          throw error;
        }
      })({ currentTarget: submit });
    });
    panel.append(intro, form);
    body.append(panel);
    void refreshChallenge().catch(report);
  }

  async function home() {
    if (!profile || !token) { login(); return; }
    const turn = ++version,
      api = client();
    resetPane();
    if (kinds.some(kind => !editors[kind])) {
      const progress = el('progress');
      progress.max = kinds.length; progress.value = 0;
      progress.setAttribute('aria-label', '工作台加载进度');
      const loading = el('div','team-loading');
      loading.append(el('h2','','正在准备工作台'),progress);
      body.append(loading);
      try { await Promise.all(kinds.map(async kind => { await loadEditor(kind); progress.value++; })); }
      catch {
        if (visible && version === turn) loading.replaceChildren(el('p','','编辑器加载失败'),button('重试', home),button('返回本地文件',back));
        return;
      }
      if (!visible || version !== turn) return;
      loading.remove();
    }
    workspaceTitle.textContent = '团队与云文档';
    fileSearch.closest('label').hidden = false;
    fileSearch.placeholder = '搜索当前分类…';
    fileSearch.value = query;
    route('返回本地文件', back, true, async () => {
      const previous = client();
      forgetLogin(token);
      importing = null;
      login();
      await previous('logout').catch(() => {});
    });
    const current = profile.teams.find((t) => t.id === team);
    const picker = select(
      '当前团队',
      profile.teams.map((t) => [t.id, t.name]),
      team,
    );
    picker.addEventListener(
      'change',
      run(async () => {
        team = picker.value;
        query = '';
        libraryScope = 'team';
        await home();
      }),
    );
    const choose = el('label', 'team-picker');
    choose.append(mark('folder'), el('span', '', '切换团队'), mark('chevron-down'), picker);
    hero(
      current?.name || '团队工作区',
      current ? '我的权限 · ' + (roleNames[current.role] || current.role) : '',
      tool('团队管理', manage, 'users', 'team-button team-primary primary'),
      ...(current ? [choose] : []),
    );
    const meter = el('section','cloud-storage team-storage');
    meter.setAttribute('aria-label','我的云存储');
    body.querySelector('.team-route').insertBefore(meter,body.querySelector('.team-account'));
    paintUsage(meter,profile);
    paintUsage(sidebarUsage,profile);
    sidebarUsage.hidden = false;
    if (!team) return;
    const owner = profile.user.id,
      currentTeam = team;
    function composer(kind) {
      const dialog = el('dialog', 'team-dialog');
      modal = dialog;
      dialog.setAttribute('aria-labelledby', 'team-compose-heading');
      const form = el('form', 'team-compose');
      const top = el('div', 'team-dialog-head');
      const heading = el('h2', '', importing ? '上传本地文件' : '新建' + formats[kind].label);
      heading.id = 'team-compose-heading';
      const dismiss = action('', () => dialog.close(), 'team-icon-button');
      dismiss.setAttribute('aria-label', '关闭');
      dismiss.append(mark('x'));
      top.append(formatMark(kind), heading, dismiss);
      const title = entry('文档名称');
      title.control.required = false;
      title.control.placeholder = '未命名' + formats[kind].label;
      title.control.value = importing?.name || '';
      const place = el('fieldset', 'team-locations');
      place.append(el('legend', '', '保存位置'));
      const canEdit = current?.role !== 'viewer';
      for (const [scope, label, description] of [
        ['personal', '个人云文档', '仅自己可见，定时同步'],
        ['team', '团队协作文档', canEdit ? '成员可按权限实时协作' : '当前团队仅授予查看权限'],
      ]) {
        const choice = el('label', 'team-location');
        const radio = el('input');
        radio.type = 'radio';
        radio.name = 'place';
        radio.value = scope;
        radio.checked = scope === 'personal';
        radio.disabled = scope === 'team' && !canEdit;
        const details = el('span');
        details.append(el('strong', '', label), el('small', '', description));
        choice.append(radio, details);
        place.append(choice);
      }
      const issue = el('p', 'team-form-error');
      issue.setAttribute('role', 'alert');
      const submit = el('button', 'team-button team-primary', importing ? '上传副本' : '创建文档');
      submit.type = 'submit';
      const cancel = action('取消', () => dialog.close(), 'team-button');
      const foot = el('div', 'team-dialog-actions');
      foot.append(cancel, submit);
      form.append(top, title.wrap, place, issue, foot);
      dialog.append(form);
      root.append(dialog);
      dialog.addEventListener(
        'close',
        () => {
          dialog.remove();
          if (modal === dialog) modal = undefined;
        },
        { once: true },
      );
      dialog.addEventListener('cancel', (e) => {
        if (submit.disabled) e.preventDefault();
      });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        void run(async () => {
          dismiss.disabled = cancel.disabled = true;
          issue.textContent = '';
          try {
            const scope = form.elements.place.value;
            const name = title.control.value.trim() || title.control.placeholder;
            const requestKey = JSON.stringify([owner, currentTeam, scope, kind, name, importing?.id]);
            if (creating?.key !== requestKey) {
              const file =
                scope === 'team'
                  ? await api('file.create', { team: currentTeam, name, type: kind })
                  : { id: 'personal-' + crypto.randomUUID(), name, type: kind };
              creating = { key: requestKey, file };
            }
            const source = importing?.content || (scope === 'personal' ? blankContent(kind) : undefined);
            await edit({ ...creating.file, owner, team: currentTeam, mode: scope }, source);
            importing = null;
            creating = null;
          } catch (e) {
            if (dialog.open) issue.textContent = e.message;
            else report(e);
          } finally {
            dismiss.disabled = cancel.disabled = false;
          }
        })({ currentTarget: submit });
      });
      dialog.showModal();
      title.control.focus();
    }
    if (importing) {
      const card = el('section', 'team-upload');
      card.append(
        formatMark(importing.type),
        el('strong', '', importing.name),
        button('上传副本', () => composer(importing.type), 'team-button team-primary'),
        button(
          '取消上传',
          async () => {
            importing = null;
            await home();
          },
          'team-text-button',
        ),
      );
      body.append(card);
    } else {
      const create = section('新建文件', 'team-create create-section');
      const cards = el('div', 'team-formats create-cards');
      for (const kind of kinds) {
        const tile = button('', () => composer(kind), 'team-create-tile office-create-card ' + kind);
        tile.setAttribute('aria-label', '新建' + formats[kind].label);
        tile.append(formatMark(kind), el('strong', '', formats[kind].label), mark('plus', 'team-tile-plus office-create-plus'));
        cards.append(tile);
      }
      create.append(cards);
      body.append(create);
    }
    const library = el('section', 'team-library');
    const libHead = el('div', 'team-lib-heading');
    libHead.append(el('h2', '', '文件库'), tool('刷新文件', async () => {
      const updated = await api('me');
      if (version !== turn) return;
      profile = updated;
      await home();
    }, 'reset', 'team-back'));
    const scopes = [['all','全部模式'],['local','本地文档'],['personal','个人云文档'],['team','团队协作'],['shared','他人分享给我']];
    const modes = select('文档模式筛选', scopes, libraryScope);
    modes.addEventListener('change', () => { libraryScope = modes.value; drawList(); });
    const filters = el('div','team-library-controls');
    const list = el('div', 'team-list');
    let groups = null;
    let failedScopes = {};
    function drawList() {
      const controls = libraryControls(drawList);
      controls.prepend(modes);
      filters.replaceChildren(controls);
      list.dataset.view = libraryLayout().view;
      list.replaceChildren();
      if (!groups) {
        list.append(el('p', 'team-empty', '正在加载文件…'));
        return;
      }
      const seen = new Set();
      const items = sortedFiles((libraryScope === 'all' ? Object.values(groups).flat() : groups[libraryScope]).filter(f => {
        const id = (['team','shared'].includes(f.scope) ? 'remote' : f.scope) + ':' + f.id;
        if (seen.has(id)) return false;
        seen.add(id);
        return f.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
      }));
      if (!items.length) {
        const empty = el('div', 'team-empty studio-empty');
        const text = failedScopes[libraryScope]
          ? '暂时无法获取这份文件列表'
          : query
            ? '没有找到匹配的文件'
            : { all: '还没有文件', local:'当前项目还没有本地文件', team: '团队还没有协作文档', personal: '还没有个人云文档', shared: '还没有人向你分享文档' }[
                libraryScope
              ];
        const art = el('div', 'empty-art');
        const img = el('img', 'empty-art-img');
        img.srcset = '/assets/optimized/empty-studio.webp 1x';
        img.src = '/assets/empty-studio.jpg';
        img.alt = '';
        img.setAttribute('aria-hidden', 'true');
        art.append(img);
        empty.append(art, el('h3', '', text));
        if (query)
          empty.append(
            button(
              '清除搜索',
              () => {
                query = '';
                fileSearch.value = '';
                drawList();
              },
              'team-text-button',
            ),
          );
        list.append(empty);
        return;
      }
      const head = el('div', 'team-list-head');
      head.append(el('span', '', '文件名称'), el('span', '', '上次更新'));
      list.append(head);
      for (const item of items) {
        const row = button(
          '',
          () => item.scope === 'local' ? openLocal(item.id) :
            edit(
              {
                ...item,
                owner,
                team: item.team_id || currentTeam,
                mode: item.scope === 'personal' ? 'personal' : 'team',
              },
              undefined,
              cached.find((f) => f.id === item.id),
            ),
          'team-file',
        );
        row.setAttribute('aria-label', '打开' + item.name);
        row.setAttribute('aria-description', formats[item.type].label);
        row.title = item.name;
        const identity = el('span', 'team-file-identity');
        identity.append(formatMark(item.type), el('strong', '', item.name));
        const updated = item.updated_at || item.updated;
        const date = updated ? new Date(updated) : null;
        const time = el(
          'span',
          'team-file-time',
          date && Number.isFinite(date.getTime())
            ? date.toLocaleDateString('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' })
            : '—',
        );
        if (date && Number.isFinite(date.getTime())) time.title = date.toLocaleString('zh-CN');
        if (libraryScope === 'all') identity.append(el('small','team-file-scope',scopes.find(([key])=>key===item.scope)[1]));
        row.append(identity, time, mark('chevron-right', 'team-row-arrow'));
        contextActions(row, () => ({
          openFile: row.disabled ? null : () => row.click(),
          copyName: () => navigator.clipboard.writeText(item.name).catch(() => toast('未能复制文件名')),
        }));
        list.append(row);
      }
    }
    filterLibrary = drawList;
    drawList();
    library.append(libHead, filters, list);
    body.append(library);
    const [clouds, files, shares, copies, localResult] = await Promise.allSettled([
      api('personal.list', { team }),
      api('files', { team }),
      api('shared'),
      listCopies(owner, profile.origin),
      localFiles(),
    ]);
    if (!visible || turn !== version) return;
    const cached = copies.value || [];
    const personal = new Map(
      (clouds.value || [])
        .filter((f) => !f.trashed && kinds.includes(f.kind))
        .map((f) => [f.id, { ...f, type: f.kind }]),
    );
    for (const copy of cached)
      if (
        copy.team === team &&
        (copy.dirty || clouds.status === 'rejected') &&
        !personal.has(copy.id) &&
        !clouds.value?.some((f) => f.id === copy.id && f.trashed)
      )
        personal.set(copy.id, copy);
    const lists = { personal: [...personal.values()], team: files.value || [], shared: shares.value || [], local: localResult.value || [] };
    groups = Object.fromEntries(Object.entries(lists).map(([scope,rows]) =>
      [scope,rows.filter(f=>Object.hasOwn(formats,f.type)).map(f=>({...f,scope}))]));
    failedScopes = {
      personal: clouds.status === 'rejected',
      team: files.status === 'rejected',
      shared: shares.status === 'rejected', local: localResult.status === 'rejected',
    };
    drawList();
    if ([clouds, files, shares].some((r) => r.status === 'rejected'))
      report(clouds.reason || files.reason || shares.reason);
  }
  async function manage() {
    const turn = ++version,
      api = client(),
      current = profile.teams.find((t) => t.id === team);
    resetPane();
    workspaceTitle.textContent = '团队管理';
    route('返回团队文件', home, true);
    const heading = el('header', 'team-management-heading');
    heading.append(el('h1', '', '团队管理'));
    if (current) {
      const caption = el('p', '', current.name);
      caption.prepend(mark('folder'));
      heading.append(caption);
    }
    body.append(heading);
    const members = el('section', 'team-members');
    const memberHead = el('div', 'team-lib-heading'),
      count = el('span', 'team-count');
    const memberTitle = el('h2', '', '团队成员');
    memberTitle.append(count);
    memberHead.append(memberTitle);
    const memberList = el('div', 'team-member-list');
    if (current) {
      members.append(memberHead);
      body.append(members);
      if (['owner', 'admin'].includes(current.role)) {
        const invitation = el('div', 'team-invite');
        invitation.hidden = true;
        const role = select('邀请权限', [
          ['edit', '可编辑'],
          ['view', '仅查看'],
        ]);
        const result = field('input', '生成的邀请链接');
        result.readOnly = true;
        const output = el('div', 'team-invite-output');
        output.hidden = true;
        const copy = button(
          '复制链接',
          async () => {
            try {
              await navigator.clipboard.writeText(result.value);
              toast('邀请链接已复制');
            } catch {
              result.focus();
              result.select();
              toast('已选中链接，可复制发送给成员');
            }
          },
          'team-button',
        );
        output.append(result, copy);
        const line = el('div', 'team-invite-line');
        const label = el('label', 'team-inline-field', '邀请权限');
        label.append(role);
        line.append(
          label,
          button(
            '生成邀请链接',
            async () => {
              const invite = await api('invite', { team, role: role.value });
              if (!/^\/join\/[a-f0-9]{48}$/.test(invite.path)) throw Error('邀请链接格式无效');
              result.value = profile.origin + invite.path;
              output.hidden = false;
              result.focus();
              result.select();
            },
            'team-button team-primary',
          ),
        );
        invitation.append(line, output);
        const toggle = tool(
          '邀请成员',
          () => {
            invitation.hidden = !invitation.hidden;
            toggle.setAttribute('aria-expanded', String(!invitation.hidden));
            if (!invitation.hidden) role.focus();
          },
          'plus',
          'team-button team-primary',
        );
        toggle.setAttribute('aria-expanded', 'false');
        memberHead.append(toggle);
        members.append(invitation);
      }
      memberList.append(el('p', 'team-empty', '正在加载成员…'));
      members.append(memberList);
    }
    const grid = el('div', 'team-admin-actions');
    const create = section('创建团队', 'team-admin-card'),
      name = entry('团队名称', 'text', 60);
    name.control.placeholder = '输入新团队名称';
    create.append(
      name.wrap,
      tool(
        '创建团队',
        async () => {
          if (!name.control.value.trim()) throw Error('请填写团队名称');
          const data = await api('team.create', { name: name.control.value.trim() });
          profile = await api('me');
          team = data.id;
          query = '';
          libraryScope = 'team';
          await home();
        },
        'folder-plus',
      ),
    );
    const join = section('加入团队', 'team-admin-card'),
      link = entry('邀请链接或邀请码');
    link.control.placeholder = '粘贴团队邀请链接或邀请码';
    join.append(
      link.wrap,
      tool(
        '接受邀请',
        async () => {
          const input = link.control.value.trim();
          let id = input;
          if (!/^[a-f0-9]{48}$/.test(input)) {
            let url;
            try { url = new URL(input); } catch { throw Error('请填写完整的邀请链接'); }
            if (url.origin !== profile.origin) throw Error('邀请来自其他服务器，请先切换服务器。');
            id = url.pathname.match(/^\/join\/([a-f0-9]{48})\/?$/)?.[1];
          }
          if (!id) throw Error('请输入完整团队邀请链接或 48 位邀请代码');
          const result = await api('join', { id });
          profile = await api('me');
          if (profile.teams.some((t) => t.id === result.teamId)) team = result.teamId;
          query = '';
          libraryScope = 'team';
          await home();
        },
        'arrow-right',
      ),
    );
    grid.append(create, join);
    body.append(grid);
    if (!current) return;
    try {
      const people = await api('members', { team });
      if (!visible || turn !== version) return;
      count.textContent = people.length;
      memberList.replaceChildren();
      for (const m of people) {
        const row = el('div', 'team-member-row');
        const name = el('strong', '', m.name),
          identity = el('span', 'team-member-name');
        if (m.id === profile.user.id) name.append(el('small', '', '我'));
        identity.append(name, el('span', '', m.demo ? '体验账户' : m.email));
        const role = el('span', 'team-role', roleNames[m.role] || m.role);
        role.dataset.role = m.role;
        row.append(avatar(m.name, m.avatar), identity, role);
        memberList.append(row);
      }
    } catch (e) {
      if (visible && turn === version) {
        memberList.replaceChildren(el('p', 'team-empty', '暂时无法加载成员'));
        report(e);
      }
    }
  }

  async function edit(file, source, cached) {
    file.origin = profile.origin;
    const turn = ++version,
      api = client(),
      badge = el('span', 'team-badge', '正在连接…'),
      people = el('span', 'team-people');
    const area = el('div', 'office-editor-body'),
      top = el('div', 'office-document-head team-document-head');
    const identity = el('div', 'office-identity');
    const title = el('strong','team-document-name',file.name);
    title.dataset.i18nSkip = '';
    badge.classList.add('office-save');
    identity.append(title, badge);
    const syncButton = button(file.mode === 'personal' ? '立即同步' : '保存到服务器', async () => {
      area.contains(document.activeElement) && document.activeElement.blur();
      await connection.sync();
    });
    const local = button('另存到本地', async () => {
      area.contains(document.activeElement) && document.activeElement.blur();
      await localCopy(file.type, structuredClone(file.content), file.name);
      toast('副本已保存到本地文件库');
    });
    const leave = button('返回团队文件', async () => {
      await finish();
      await home();
    });
    const recover = button('保存本地副本并离开', async () => {
      if (area.contains(document.activeElement)) document.activeElement.blur();
      await localCopy(file.type, structuredClone(file.content), file.name);
      await finish(true);
      await home();
      toast('当前修改已保存到本地文件库');
    });
    recover.hidden = true;
    area.addEventListener('keydown', event => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase()==='s' && !event.altKey && !event.isComposing) {
        event.preventDefault();
        if (!syncButton.hidden && !syncButton.disabled) syncButton.click();
      }
    });
    leave.className = 'office-back icon-button';
    leave.setAttribute('aria-label','返回团队文件');
    leave.dataset.tip = '返回团队文件';
    leave.replaceChildren(mark('arrow-left'));
    syncButton.classList.add('save-now','primary');
    local.classList.add('export-action');
    local.setAttribute('aria-label','另存到本地');
    local.dataset.tip = '另存到本地';
    local.replaceChildren(mark('download'),el('span','document-action-label','另存到本地'));
    const tools = el('div','office-document-actions');
    tools.append(syncButton,local,recover);
    people.dataset.i18nSkip = '';
    top.append(leave,el('span','office-head-divider'),formatMark(file.type),identity,people,tools);
    let native,
      baseline,
      connection,
      deferred = false;
    function redraw() {
      if (!native || !connection) return;
      const next = readModel(connection.doc, file.type);
      if (JSON.stringify(next) === JSON.stringify(baseline)) return;
      if (native.refreshCells?.(next)) {
        file.content = next;
        baseline = structuredClone(next);
        return;
      }
      const input = document.activeElement;
      if (file.type === 'sheet' && area.contains(input) && input.matches('input,textarea')) {
        if (!deferred) {
          deferred = true;
          input.addEventListener(
            'blur',
            () =>
              queueMicrotask(() => {
                deferred = false;
                if (active?.file === file) redraw();
              }),
            { once: true },
          );
        }
        return;
      }
      file.content = next;
      baseline = structuredClone(next);
      native.refresh?.();
    }
    connection = await openSync(api, file, {
      source,
      cached,
      onChange: () => queueMicrotask(redraw),
      status: (text, names) => {
        if (active?.file === file && !connection?.writable) onTeamDocument(null);
        if (connection?.blocked) {
          area.inert = true;
          recover.hidden = false;
          syncButton.disabled = true;
        }
        badge.textContent = text;
        people.textContent = file.mode === 'team' && names.length ? '在线 · ' + names.join('、') : '';
      },
    });
    if (turn !== version || !visible) {
      await connection.close();
      return;
    }
    file.content = readModel(connection.doc, file.type);
    baseline = structuredClone(file.content);
    function changed() {
      if (!connection.writable) return;
      if (!['word', 'python', 'board'].includes(file.type)) writeModel(connection.doc, file.type, baseline, file.content);
      baseline = structuredClone(file.content);
    }
    resetPane();
    root.classList.add('team-editing');
    workspaceTitle.textContent = '编辑文档';
    headerSlot.replaceChildren(top);
    headerSlot.hidden = false;
    body.append(editorActionBar(area, file.type, connection.writable, openGenerate), area);
    try {
      native = connection.writable || file.type === 'board'
        ? editors[file.type](area, file, changed, toast, {
          draftPrompt, saveLocal, exportOffice, editable: connection.writable, awareness: connection.awareness,
        }, connection.doc)
        : viewer(area, file);
    } catch (e) {
      await connection.close();
      await home();
      throw e;
    }
    syncButton.hidden = !connection.writable;
    if (file.mode === 'team') {
      const comments = commentButton(body,file,{ api, user:profile.user.id, canResolve:connection.writable });
      const history = cloudVersionsButton(body,file,{
        api,connection,
        async reopen() {
          if (active?.file !== file) return;
          await finish(true);
          try { await edit(file); } catch (e) { await home(); report(e); }
        },
        preview(parent,title,content) {
          const dialog=el('dialog','team-version-preview');
          const heading=el('header','discussion-head');
          const label=el('h2','',title);
          label.dataset.i18nSkip='';
          heading.append(label,action('关闭',()=>dialog.close(),'office-button'));
          const view=el('div','team-version-body');
          view.dataset.i18nSkip='';
          dialog.append(heading,view);
          parent.append(dialog);
          dialog.showModal();
          let instance;
          try { instance=viewer(view,{...file,content}); }
          catch (error) { dialog.remove(); throw error; }
          dialog.addEventListener('close',()=>{ instance?.destroy?.(); dialog.remove(); },{once:true});
        },
      });
      tools.insertBefore(comments,local);
      tools.insertBefore(history,local);
    }
    const opened = { connection, file, area, native, recover, agentId: crypto.randomUUID(), revision: 0, closing: false };
    opened.refreshAfterEdit = (focus) => {
      file.content = readModel(connection.doc, file.type);
      baseline = structuredClone(file.content);
      native.refresh?.(focus);
    };
    active = opened;
    connection.doc.on('update', () => { opened.revision++; });
    if (file.type !== 'board' && connection.writable && profile?.user.id === file.owner) {
      onTeamDocument({ id: opened.agentId, type: file.type, name: file.name, online: true,
        permissionKey: 'cloud:' + file.owner + ':' + file.id });
    }
  }
  async function finish(discard = false) {
    const current = active;
    if (!current) return;
    if (current.area.contains(document.activeElement)) document.activeElement.blur();
    current.closing = true;
    current.area.inert = true;
    try {
      await current.connection.close({ discard });
    } catch (e) {
      current.closing = false;
      current.area.inert = current.connection.blocked;
      current.recover.hidden = false;
      throw e;
    }
    current.native.destroy?.();
    if (active === current) {
      active = null;
      onTeamDocument(null);
    }
  }

  function agentDocument(id) {
    if (!visible || !token || !active || active.closing || active.agentId !== id ||
        active.file.owner !== profile?.user.id || !active.connection.writable) return null;
    if (active.area.contains(document.activeElement)) document.activeElement.blur();
    return active;
  }
  async function backgroundSync() {
    if (!profile || !token || background) return;
    background = true;
    const owner = profile.user.id,
      api = client(),
      account = token;
    try {
      if (active?.file.mode === 'personal') await active.connection.sync();
      for (const file of await listCopies(owner, profile.origin)) {
        if (account !== token) break;
        if (file.dirty && file.id !== active?.file.id) await syncCopy(api, file).catch(() => {});
      }
    } catch (e) {
      if (visible) report(e);
    } finally {
      background = false;
    }
  }
  setInterval(backgroundSync, 5 * 60000);
  installCloseGuard(() => active);
  return {
    previewFile(target) {
      return visible && active && !active.closing && token && active.connection.writable &&
        active.agentId === target.id && active.revision === target.revision ? active.file : null;
    },
    beginAgentEdit(id) {
      const opened = agentDocument(id);
      if (!opened) return null;
      const { file, connection, revision } = opened;
      return { id, type: file.type, name: file.name, revision, online: true,
        snapshot: snapshot({ ...file, content: readModel(connection.doc, file.type) }) };
    },
    async applyAgentEdit(target, operations) {
      const opened = agentDocument(target.id);
      if (!opened) throw Error('文档已关闭或编辑权限已变更。');
      if (opened.revision !== target.revision) throw Error('文档已有新修改，请根据最新内容重新发送。');
      const { file, connection } = opened;
      const before = readModel(connection.doc, file.type);
      const result = applyOperations({ ...file, content: before }, operations);
      writeModel(connection.doc, file.type, before, result.content, { replaceWord: true });
      opened.refreshAfterEdit(result.focus);
      const revision = opened.revision;
      const updated = snapshot(file);
      let saved = false;
      try { saved = await connection.sync(); } catch (error) { report(error); }
      return { revision, changes: result.changes, name: file.name, saved, snapshot: updated };
    },
    overview: run(async () => {
      await finish();
      if (profile && token) await home();
      else login();
    }),
    async open(file) {
      const turn = ++version;
      if (!visible) {
        previousSearch = fileSearch.value;
        const saved = localStorage.getItem(sessionKey) || sessionStorage.getItem(sessionKey);
        if (saved !== token) { profile = null; team = null; query = ''; token = saved; }
      }
      visible = true;
      root.hidden = false;
      importing = file;
      resetPane();
      workspaceTitle.textContent = '团队与云文档';
      if (!token) {
        login();
        return;
      }
      try {
        profile = await getAccount();
        if (turn !== version) return;
        team = profile.teams.some((t) => t.id === team) ? team : profile.teams[0]?.id;
        await home();
      } catch (e) {
        if (turn !== version) return;
        if (e.status === 401) {
          forgetLogin(token);
          login();
        } else if (profile && token) {
          await home();
          return;
        } else {
          route('返回本地文件', back);
          hero(
            '服务器暂时无法连接',
            '',
            tool('重试', () => this.open(file), 'reset'),
            button('退出并切换服务器', async () => {
              const previous = client();
              forgetLogin(token);
              await previous('logout').catch(() => {});
              selectServer(await client(null)('server.info'));
            }),
          );
        }
        report(e);
      }
    },
    search(value) {
      query = value;
      filterLibrary?.();
    },
    get visible() {
      return visible;
    },
    async hide() {
      await finish();
      version++;
      visible = false;
      root.hidden = true;
      importing = null;
      creating = null;
      resetPane();
      fileSearch.value = previousSearch;
      fileSearch.placeholder = '搜索文件…';
    },
  };
}
