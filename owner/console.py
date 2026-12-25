"""Local owner console with independent credentials for each deployment."""
import argparse
import base64
import hashlib
import json
import os
import secrets
import sys
import time
from pathlib import Path
from urllib.request import Request, build_opener, HTTPRedirectHandler, ProxyHandler
from nacl.public import Box, PrivateKey, PublicKey

def configure_site(site):
    from urllib.parse import urlsplit
    global SITE, URL, HOME, SERVER_KEY
    parsed = urlsplit(site)
    if (not parsed.hostname or parsed.username is not None or parsed.password is not None
            or parsed.path not in ('', '/') or parsed.query or parsed.fragment
            or parsed.scheme not in ('https', 'http')
            or (parsed.scheme == 'http' and parsed.hostname not in ('localhost','127.0.0.1','::1'))):
        raise ValueError('请使用站点的 HTTPS 地址或本机回环地址')
    SITE = parsed.scheme + '://' + parsed.netloc.lower()
    URL = SITE + '/owner/control'
    root = Path(os.getenv('TOGEDOC_OWNER_DIR', Path.home()/'.togedoc-owner'))
    HOME = root / hashlib.sha256(SITE.encode()).hexdigest()
    SERVER_KEY = HOME / 'server.pub'


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args):return None


def write_once(path,data):
    with os.fdopen(os.open(path,os.O_EXCL|os.O_CREAT|os.O_WRONLY,0o600),'wb') as f:f.write(data)


def identity():
    HOME.mkdir(parents=True,exist_ok=True,mode=0o700)
    path=HOME/'owner.key'
    if not path.exists():write_once(path,bytes(PrivateKey.generate()))
    return PrivateKey(path.read_bytes())


def fetch(request):
    with build_opener(ProxyHandler({}),NoRedirect()).open(request,timeout=16) as response:return response.read(1024*1024)


def pair(fingerprint):
    raw=base64.b64decode(json.loads(fetch(URL+'/key'))['public'],validate=True)
    PublicKey(raw)
    if not secrets.compare_digest(hashlib.sha256(raw).hexdigest()[:32],fingerprint.lower()):
        raise ValueError('服务器指纹与配对时显示的指纹不匹配')
    path=SERVER_KEY
    if path.exists():
        if path.read_bytes()!=raw: raise ValueError('服务器密钥已更改，需要重新配对')
    else:write_once(path,raw)


def call(action,args=None):
    path=SERVER_KEY
    if not path.exists():raise ValueError('尚未验证服务器公钥。请完成服务器配对。')
    box=Box(identity(),PublicKey(path.read_bytes()))
    nonce=secrets.token_hex(16)
    data=json.dumps(dict(purpose='owner-request-v1',id=nonce,time=int(time.time()),action=action,args=args or {})).encode()
    raw=fetch(Request(URL,data=bytes(box.encrypt(data)),headers={'Content-Type':'application/octet-stream'},method='POST'))
    reply=json.loads(box.decrypt(raw))
    if reply.get('purpose')!='owner-response-v1' or reply.get('id')!=nonce:raise ValueError('服务器回执验证失败')
    if 'error' in reply:raise ValueError(reply['error'])
    return reply['value']


def gui():
    import tkinter as tk
    from tkinter import ttk,messagebox,simpledialog
    from concurrent.futures import ThreadPoolExecutor
    import queue
    pool=ThreadPoolExecutor(max_workers=1)
    results=queue.Queue()
    root=tk.Tk();root.title('Togedoc · 站点管理');root.geometry('890x610');root.minsize(680,460)
    frame=ttk.Frame(root,padding=18);frame.pack(fill='both',expand=True)
    ttk.Label(frame,text='Togedoc 站点管理',font=('Helvetica Neue',24,'bold')).pack(anchor='w')
    ttk.Label(frame,text=SITE+'  ·  本机所有者控制台').pack(anchor='w',pady=(3,12))
    tabs=ttk.Notebook(frame);tabs.pack(fill='both',expand=True)
    overview=ttk.Frame(tabs,padding=12);accounts=ttk.Frame(tabs,padding=12);audit=ttk.Frame(tabs,padding=12)
    for widget,label in [(overview,'运行状态'),(accounts,'账号管理'),(audit,'操作记录')]:tabs.add(widget,text=label)
    invites=ttk.Frame(tabs,padding=12);tabs.add(invites,text='注册邀请码')
    github=ttk.Frame(tabs,padding=12);tabs.add(github,text='GitHub 登录')
    github_state=tk.StringVar(value='正在读取状态…')
    ttk.Label(github,textvariable=github_state).pack(anchor='w')
    def github_status():
        request('status',{},lambda data:github_state.set('GitHub 登录已启用' if data.get('github_login') else '等待配置 GitHub OAuth App'))
    for label,value in [('Homepage URL',SITE),('Authorization callback URL',SITE+'/api/auth/github/callback')]:
        ttk.Label(github,text=label).pack(anchor='w',pady=(6,0))
        box=ttk.Entry(github,width=66);box.insert(0,value);box.configure(state='readonly');box.pack(anchor='w')
    import webbrowser
    ttk.Button(github,text='在 GitHub 创建 OAuth App',command=lambda:webbrowser.open('https://github.com/settings/applications/new')).pack(anchor='w',pady=5)
    ttk.Label(github,text='Client ID').pack(anchor='w')
    client_id=ttk.Entry(github,width=54);client_id.pack(anchor='w')
    ttk.Label(github,text='Client Secret').pack(anchor='w')
    client_secret=ttk.Entry(github,width=54,show='•');client_secret.pack(anchor='w')
    def save_github():
        def saved(_):
            client_secret.delete(0,'end')
            github_status()
        request('configure_github',{'clientId':client_id.get().strip(),'clientSecret':client_secret.get().strip()},saved)
    ttk.Button(github,text='保存并启用',command=save_github).pack(anchor='w',pady=8)
    status=tk.StringVar(value='正在连接服务器…')
    ttk.Label(frame,textvariable=status).pack(anchor='w',pady=(8,0))
    def request(action,args,callback):
        status.set('正在连接服务器…')
        future=pool.submit(call,action,args)
        future.add_done_callback(lambda result:results.put((result,callback)))
    def poll():
        while not results.empty():
            future,callback=results.get()
            try:
                value=future.result();status.set('服务器身份已验证 · '+time.strftime('%H:%M:%S'));callback(value)
            except Exception as e:status.set('操作未完成 · '+str(e))
        root.after(120,poll)
    overview_info=tk.StringVar();ttk.Label(overview,textvariable=overview_info,font=('Helvetica Neue',15),justify='left').pack(anchor='w',pady=8)
    def refresh():
        def shown(s):
            storage=s.get('storage')
            storage_line=''
            if storage and 'defaultCap' in storage:
                cap=f"{storage['defaultCap']/1048576:,.0f} MiB" if storage['defaultCap'] else '无限制'
                storage_line=f"\n\n全站合计已用 {storage['used']/1048576:,.2f} MiB    每账号默认上限 {cap}"
            overview_info.set(f"网站访问    {s['website']}       新账号注册    {s['registration']}\n\n注册账号    {s['registered']}       已停用    {s['disabled']}       团队    {s['teams']}\n\n协作文档    {s['team_documents']}       个人云端文档    {s['cloud_documents']}\n\n实时编辑连接    {s['editing_connections']}       活跃协作文档    {s['active_documents']}\n\n服务运行    {s['uptime_minutes']} 分钟       磁盘剩余    {s['disk_free_mb']//1024} GB"+storage_line)
        request('status',{},shown)
    def command(label,action,args):
        if messagebox.askyesno('确认操作',label+'？',parent=root):
            def done(value):
                if action=='backup':messagebox.showinfo('数据库备份完成',value['target'],parent=root)
                refresh()
                if action in ('enable','disable','revoke'):search()
            request(action,args,done)
    toolbar=ttk.Frame(overview);toolbar.pack(anchor='w',pady=12)
    ttk.Button(toolbar,text='刷新状态',command=refresh).pack(side='left')
    for label,action,value in [('关闭网站访问','maintenance',True),('开放网站访问','maintenance',False),('暂停注册','registration_closed',True),('开放注册','registration_closed',False)]:
        ttk.Button(toolbar,text=label,command=lambda l=label,a=action,v=value:command(l,a,{'enabled':v})).pack(side='left',padx=2)
    def set_quota():
        value=simpledialog.askinteger('云存储上限','每个账号的默认容量（MiB，0 表示无上限）',minvalue=0,maxvalue=2**30,parent=root)
        if value is not None: request('account_default_limit',{'mib':value},lambda _:refresh())
    ttk.Button(overview,text='设置每账号默认上限',command=set_quota).pack(anchor='w')
    ttk.Button(overview,text='备份服务器文档数据库',command=lambda:command('创建服务器端 SQLite 备份','backup',{})).pack(anchor='w')
    bar=ttk.Frame(accounts);bar.pack(fill='x')
    term=tk.StringVar();ttk.Label(bar,text='姓名或邮箱').pack(side='left')
    entry=ttk.Entry(bar,textvariable=term);entry.pack(side='left',fill='x',expand=True,padx=6)
    offset=0
    tree=ttk.Treeview(accounts,columns=('name','email','state','storage','created'),show='headings',selectmode='browse')
    for col,label,width in [('name','姓名',110),('email','邮箱',240),('state','状态',65),('storage','已用 / 账号上限',180),('created','注册日期',110)]:
        tree.heading(col,text=label);tree.column(col,width=width)
    def space(r):
        if 'effectiveCap' not in r:return '暂未获取'
        cap=f"{r['effectiveCap']/1048576:g} MiB" if r['effectiveCap'] else '无上限'
        return f"{r['used']/1048576:.2f} MiB / {cap}" + ('（默认）' if r['overrideCap'] is None else '')
    def listing(rows):
        tree.delete(*tree.get_children())
        for r in rows:tree.insert('','end',iid=r['id'],values=(r['name'],r['email'],'停用' if r['disabled'] else '正常',space(r),r['created_at'][:10]))
    def search(step=0):
        nonlocal offset
        offset=max(0,offset+step) if step else 0
        request('accounts',{'query':term.get(),'offset':offset},listing)
    entry.bind('<Return>',lambda e:search())
    for label,fn in [('查询',search),('上一页',lambda:search(-30)),('下一页',lambda:search(30))]:ttk.Button(bar,text=label,command=fn).pack(side='left')
    tree.pack(fill='both',expand=True,pady=8)
    actions=ttk.Frame(accounts);actions.pack(anchor='w')
    def selected(label,op):
        if not tree.selection():return messagebox.showinfo('账号管理','请先选择一个账号')
        key=tree.selection()[0];command(label+' · '+tree.item(key,'values')[1],op,{'id':key})
    for label,op in [('停用账号','disable'),('恢复账号','enable'),('强制退出所有设备','revoke')]:
        ttk.Button(actions,text=label,command=lambda l=label,o=op:selected(l,o)).pack(side='left')
    def account_quota(inherit=False):
        if not tree.selection():return messagebox.showinfo('账号管理','请先选择一个账号')
        key=tree.selection()[0]
        mb=0 if inherit else simpledialog.askinteger('账号上限',tree.item(key,'values')[1]+' 的云存储上限（MiB，0 表示无上限）',minvalue=0,maxvalue=2**30,parent=root)
        if mb is not None:request('account_limit',{'id':key,'mib':mb,'inherit':inherit},lambda _:search())
    ttk.Button(actions,text='设置账号上限',command=account_quota).pack(side='left')
    ttk.Button(actions,text='跟随默认上限',command=lambda:account_quota(True)).pack(side='left')
    log=tk.Text(audit,wrap='word',height=12);log.pack(fill='both',expand=True)
    def history(rows):
        log.config(state='normal');log.delete('1.0','end')
        names={'disable':'停用账号','enable':'恢复账号','revoke':'撤销会话','backup':'数据库备份','maintenance':'维护模式','registration_closed':'暂停注册'}
        for r in rows:log.insert('end',r['created']+'   '+names.get(r['action'],r['action'])+'   '+r['target']+'\n')
        if not rows:log.insert('end','暂无管理操作记录')
        log.config(state='disabled')
    mode_label=tk.StringVar()
    ttk.Label(invites,textvariable=mode_label).pack(anchor='w',pady=5)
    actions=ttk.Frame(invites);actions.pack(anchor='w')
    def set_policy(enabled):
        def saved(_):load_invites()
        request('invite_only',{'enabled':enabled},saved)
    ttk.Button(actions,text='只允许邀请注册',command=lambda:set_policy(True)).pack(side='left')
    ttk.Button(actions,text='取消邀请码限制',command=lambda:set_policy(False)).pack(side='left')
    issued=tk.StringVar()
    def generated(r):
        issued.set(r['code'])
        load_invites()
    ttk.Button(actions,text='生成单次邀请码',command=lambda:request('generate_invite',{},generated)).pack(side='left')
    ttk.Label(invites,text='新码有效期 7 天，可注册一个账号。请在生成后复制。').pack(anchor='w',pady=(12,3))
    copy_bar=ttk.Frame(invites);copy_bar.pack(fill='x')
    ttk.Entry(copy_bar,textvariable=issued,state='readonly').pack(side='left',fill='x',expand=True)
    def copy_code():
        if issued.get():
            root.clipboard_clear();root.clipboard_append(issued.get());status.set('邀请码已复制')
    ttk.Button(copy_bar,text='复制新码',command=copy_code).pack(side='left')
    codes=ttk.Treeview(invites,columns=('hint','state','expires'),show='headings',selectmode='browse',height=8)
    for col,label in [('hint','邀请码尾号'),('state','状态'),('expires','到期时间')]:codes.heading(col,text=label)
    codes.pack(fill='both',expand=True,pady=8)
    def load_invites():
        def shown(r):
            policy='只允许邀请注册' if r['required'] else '开放注册'
            mode_label.set('当前生效：'+('暂停注册' if r['closed'] else policy))
            codes.delete(*codes.get_children())
            for row in r['items']:
                state='已使用' if row['used'] else '已撤销' if row['revoked'] else '已过期' if row['expires']<=time.time() else '可用'
                codes.insert('','end',iid=row['id'],values=(row['hint'],state,time.strftime('%Y-%m-%d %H:%M',time.localtime(row['expires']))))
        request('invites',{},shown)
    def revoke():
        selected=codes.selection()
        if selected and messagebox.askyesno('撤销邀请码','撤销尾号 '+str(codes.item(selected[0],'values')[0])+' 的邀请码？',parent=root):
            request('revoke_invite',{'id':selected[0]},lambda _:load_invites())
    ttk.Button(invites,text='撤销选中邀请码',command=revoke).pack(anchor='w')
    get_log=lambda:request('audit',{},history)
    ttk.Button(audit,text='刷新记录',command=get_log).pack(anchor='w')
    def changed(event):
        selected_tab=tabs.index('current')
        if selected_tab==1:search()
        elif selected_tab==2:get_log()
        elif selected_tab==3:load_invites()
        elif selected_tab==4:github_status()
        else:refresh()
    tabs.bind('<<NotebookTabChanged>>',changed)
    poll();root.mainloop();pool.shutdown(wait=False,cancel_futures=True)


def main():
    parser = argparse.ArgumentParser(description='Togedoc self-hosted administration')
    parser.add_argument('--site', required=True, help='Origin of your Togedoc installation')
    commands = parser.add_subparsers(dest='command')
    commands.add_parser('public', help='Create a local identity and print the public key')
    binding = commands.add_parser('pair', help='Verify the server fingerprint')
    binding.add_argument('fingerprint')
    commands.add_parser('status', help='Get the live status of this deployment')
    commands.add_parser('invite', help='Generate one registration code')
    policy = commands.add_parser('registration', help='Change registration policy')
    policy.add_argument('mode', choices=['invite', 'open', 'closed'])
    args = parser.parse_args()
    configure_site(args.site)
    if args.command == 'public':
        print(base64.b64encode(bytes(identity().public_key)).decode())
    elif args.command == 'pair':
        if not (HOME/'owner.key').is_file():
            parser.error('Create a local public key before pairing.')
        pair(args.fingerprint)
        print(json.dumps(call('status'), ensure_ascii=False))
    elif args.command == 'status':
        print(json.dumps(call('status'), ensure_ascii=False))
    elif args.command == 'invite':
        print(call('generate_invite')['code'])
    elif args.command == 'registration':
        if args.mode != 'closed':
            call('invite_only', {'enabled': args.mode == 'invite'})
        call('registration_closed', {'enabled': args.mode == 'closed'})
        print(call('status')['registration'])
    else:
        gui()


if __name__ == '__main__':
    if sys.stdout is not None and not sys.stdout.isatty() and hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    main()
