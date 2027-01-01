"""GitHub OAuth for the website and the desktop client's browser handoff."""
import asyncio
from .keys import SESSION_CLAIMS_KEY
import base64
import hashlib
import json
import os
import re
import secrets
import tempfile
import time
from html import escape
from urllib.parse import urlencode, urlsplit

import aiohttp
import bcrypt
from aiohttp import web
from .db import now, uid
from .human_check import BASE as HUMAN_PATH

BASE = '/api/auth/github'
COOKIE = 'togedoc_github'
TTL = 600
TOKEN = re.compile(r'[A-Za-z0-9_-]{43}')
RETURN_PATH = re.compile(r'/(?:join|file)/[A-Za-z0-9_-]{1,128}')


class AuthorizationFailed(Exception):
    pass


def challenge(secret):
    return base64.urlsafe_b64encode(hashlib.sha256(secret.encode()).digest()).decode().rstrip('=')


def page(title, content, status=200, *, github_redirect=False):
    return web.Response(status=status, content_type='text/html', charset='utf-8', text=f'''<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{escape(title)} · Togedoc</title><script src="/assets/appearance-1.13.js"></script><style>
*{{box-sizing:border-box}}body{{margin:0;background:var(--palette-canvas,#eef3ef);color:var(--palette-ink,#182337);font:16px/1.55 system-ui,sans-serif;display:grid;place-items:center;min-height:100svh;padding:20px}}
main{{background:var(--palette-surface,white);border:1px solid var(--palette-border,#dce3eb);border-radius:16px;width:min(100%,420px);padding:28px}}
h1{{font-size:22px;margin:12px 0}}p{{overflow-wrap:anywhere}}label,input,button{{display:block;width:100%}}label{{margin:14px 0}}input,button{{font:inherit;padding:9px 12px;background:var(--palette-surface,white);color:var(--palette-ink,#182337);border:1px solid var(--palette-border,#c1cdd9);border-radius:7px}}
button{{cursor:pointer;background:var(--palette-brand,#19704a);color:var(--palette-on-brand,white);border:0;margin:12px 0}}a{{color:var(--palette-link,#195a40)}}[role=alert]{{color:light-dark(#982a23,#ff9ca6)}}code{{font-size:20px;user-select:all}}
</style></head><body><main><b>Togedoc</b><h1>{escape(title)}</h1>{content}</main></body></html>''',
        headers={'Cache-Control':'no-store','Referrer-Policy':'same-origin','X-Frame-Options':'DENY',
                 'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self'; media-src 'self'; form-action 'self'"+(" https://github.com" if github_redirect else "")+"; frame-ancestors 'none'; base-uri 'none'"})


def problem(message, status=400):
    return page('GitHub 登录', '<p role="alert">'+escape(message)+'</p><a href="/">返回 Togedoc</a>', status)


class GitHubLogin:
    def __init__(self, service, error_type):
        self.service, self.service_error = service, error_type
        self.origin = os.getenv('APP_ORIGIN','').rstrip('/')
        self.file = service.db.directory / 'github-oauth.json'
        self.config = json.loads(self.file.read_text()) if self.file.is_file() else {}
        self.flows = {}
        self.grants = {}
        self.email_proofs = {}
        columns = {row['name'] for row in service.db.all('PRAGMA table_info(users)')}
        if 'github_id' not in columns:
            service.db.execute('ALTER TABLE users ADD COLUMN github_id TEXT')
        service.db.execute('CREATE UNIQUE INDEX IF NOT EXISTS users_github_unique ON users(github_id) WHERE github_id IS NOT NULL')

    @property
    def enabled(self):
        origin = urlsplit(self.origin)
        valid_origin = origin.scheme == 'https' or (origin.scheme == 'http' and origin.hostname in ('localhost','127.0.0.1'))
        return bool(valid_origin and self.config.get('id') and self.config.get('secret'))

    def configure(self, args):
        client, secret = args.get('clientId',''), args.get('clientSecret','')
        if not isinstance(client,str) or not re.fullmatch(r'[A-Za-z0-9_-]{8,128}',client):
            raise ValueError('Client ID 格式无效')
        if not isinstance(secret,str) or not re.fullmatch(r'[A-Za-z0-9_-]{20,256}',secret):
            raise ValueError('Client Secret 格式无效')
        config = {'id':client,'secret':secret}
        with tempfile.NamedTemporaryFile(mode='w',dir=self.file.parent,delete=False) as stream:
            json.dump(config,stream)
        os.replace(stream.name,self.file)
        self.config = config
        self.flows.clear()
        self.grants.clear()
        self.email_proofs.clear()

    def fail(self, status, message):
        raise self.service_error(status, message)

    def prune(self):
        for store in (self.flows,self.grants,self.email_proofs):
            for token in [k for k,v in store.items() if v['expires'] <= time.monotonic()]:
                del store[token]

    def cookie(self, result, value):
        result.set_cookie(COOKIE,value,path=BASE,max_age=TTL,secure=self.origin.startswith('https://'),httponly=True,samesite='Lax')
        return result

    def challenge_page(self, request, method, error='', status=200, email=''):
        human=self.service.human
        key,binding=human.issue(request,method)
        media=HUMAN_PATH+'/'+method+'/'+key
        address=escape(email,quote=True)
        fields=''
        title,button='人机验证','继续使用 GitHub'
        if method in ('signup','login'):
            signup=method=='signup'
            title='用邮箱注册' if signup else '邮箱密码登录'
            button='验证并绑定 GitHub' if signup else '登录'
            email_hint='<p>请使用已在你的 GitHub 账号中验证的邮箱。</p>' if signup else ''
            fields=email_hint+'<label>邮箱地址<input type="email" name="email" required maxlength="120" autocomplete="username" value="'+address+'"></label>'
            password_attrs='autocomplete="new-password" minlength="8"' if signup else 'autocomplete="current-password"'
            fields+='<label>Togedoc 密码<input type="password" name="password" required maxlength="128" '+password_attrs+'></label>'
            if signup:
                fields+='<label>确认密码<input type="password" name="confirmPassword" required autocomplete="new-password" maxlength="128"></label>'
        form=('<form method="post"><input type="hidden" name="challenge" value="'+key+'">'+fields+
              '<img src="'+media+'/image" width="230" height="75" alt="六位数字验证码">'
              '<details><summary>听验证码（英语数字）</summary><audio controls preload="none" src="'+media+'/audio"></audio></details>'
              '<label>输入六位数字<input name="answer" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="off" required></label>'
              '<button>'+button+'</button></form><a href="'+escape(request.rel_url.path_qs,quote=True)+'">换一张</a>')
        if method=='github' and self.service.github_bound:
            for target,label in (('login','用邮箱密码登录'),('signup','用邮箱注册并绑定 GitHub')):
                href=request.rel_url.with_query({**request.query,'method':target})
                form+='<p><a href="'+escape(str(href),quote=True)+'">'+label+'</a></p>'
        if error: form='<p role="alert">'+escape(error)+'</p>'+form
        return human.bind(page(title,form,status,github_redirect=method!='login'),method,binding)

    async def new_password(self,data):
        password=data.get('password')
        if not isinstance(password,str) or len(password)<8 or len(password.encode())>72:
            raise ValueError('密码至少需要 8 个字符，最多 72 个 UTF-8 字节。')
        if password!=data.get('confirmPassword'):
            raise ValueError('两次输入的密码不一致。')
        return (await self.service.password_work(bcrypt.hashpw,password.encode(),bcrypt.gensalt(12))).decode()

    async def start(self, request):
        svc=self.service
        method=request.query.get('method','github')
        if method not in (('github','signup','login') if svc.github_bound else ('github',)):
            return problem('登录方式无效。')
        if method!='login' and not self.enabled: return problem('本站尚未启用 GitHub 登录。',503)
        svc.limit_auth(request)
        self.prune()
        native=request.query.get('desktop','')
        if native and not TOKEN.fullmatch(native): return problem('桌面登录请求无效。')
        dest=request.query.get('next','/')
        dest=dest if RETURN_PATH.fullmatch(dest) else '/'
        signup=None
        if method=='signup' and svc.owner.registration_closed: return problem('目前已暂停新账号注册。',403)
        if svc.registration_mode != 'legacy':
            if request.method!='POST': return self.challenge_page(request,method)
            if request.content_type!='application/x-www-form-urlencoded' or (request.content_length or 0)>4096:
                return problem('验证请求无效。')
            data=await request.post()
            email=str(data.get('email','')).strip().lower()[:121]
            if not svc.human.consume(request,data.get('challenge'),data.get('answer'),method):
                return self.challenge_page(request,method,'验证码错误或已过期，请重新输入。',403,email)
            if method=='login':
                try: user=await svc.password_user(email,data.get('password'))
                except self.service_error as exc: return self.challenge_page(request,method,exc.message,exc.status,email)
                return self.finish(user,native,dest)
            if method=='signup':
                if len(email)>120 or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',email):
                    return self.challenge_page(request,method,'请输入有效邮箱地址。',400,email)
                try: digest=await self.new_password(data)
                except ValueError as exc: return self.challenge_page(request,method,str(exc),400,email)
                except self.service_error as exc: return self.challenge_page(request,method,exc.message,exc.status,email)
                signup={'email':email,'password':digest}
        if len(self.flows)>=4096: return problem('登录请求较多，请稍后再试。',429)
        state,binding,verifier=(secrets.token_urlsafe(32) for _ in range(3))
        self.flows[state]=dict(binding=binding,verifier=verifier,desktop=native,dest=dest,
                               signup=signup,expires=time.monotonic()+TTL)
        query=urlencode(dict(client_id=self.config['id'], redirect_uri=self.origin+BASE+'/callback',scope='user:email',
            state=state,code_challenge=challenge(verifier),code_challenge_method='S256'))
        redirect=web.HTTPSeeOther if request.method=='POST' else web.HTTPFound
        return self.cookie(redirect('https://github.com/login/oauth/authorize?'+query,headers={'Referrer-Policy':'no-referrer'}),binding)

    async def identity(self, code, verifier, requested_email=None):
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=15),headers={'Accept':'application/json','User-Agent':'Togedoc'}) as http:
            async with http.post('https://github.com/login/oauth/access_token',allow_redirects=False,data={
                'client_id':self.config['id'],'client_secret':self.config['secret'],'redirect_uri':self.origin+BASE+'/callback',
                'code':code,'code_verifier':verifier}) as result:
                result.raise_for_status()
                token=(await result.json()).get('access_token')
                if not token: raise AuthorizationFailed('授权未完成或已过期，请重新登录。')
            headers={'Authorization':'Bearer '+token}
            async with http.get('https://api.github.com/user',headers=headers,allow_redirects=False) as result:
                result.raise_for_status()
                account=await result.json()
            if type(account.get('id')) is not int or account['id']<=0: raise AuthorizationFailed('未能确认 GitHub 身份。')
            async with http.get('https://api.github.com/user/emails?per_page=100',headers=headers,allow_redirects=False) as result:
                result.raise_for_status()
                emails=await result.json()
        verified=[r for r in emails if r.get('verified') is True]
        addresses=frozenset(r['email'].strip().lower() for r in verified)
        if requested_email:
            if requested_email not in addresses:
                raise AuthorizationFailed('注册邮箱尚未在本次授权的 GitHub 账号中验证。请确认邮箱后重新注册。')
            email=requested_email
        else:
            email=next((r['email'].strip().lower() for r in verified if r.get('primary') is True),'')
        return str(account['id']),str(account.get('name') or account['login'])[:32],email,addresses

    async def callback(self, request):
        self.prune()
        state=request.query.get('state','')
        flow=self.flows.get(state)
        if not flow or 'verifier' not in flow or not secrets.compare_digest(flow['binding'].encode(),request.cookies.get(COOKIE,'').encode()):
            return problem('授权页面已失效，请在发起登录的浏览器中重试。')
        self.flows.pop(state)
        if request.query.get('error') or not request.query.get('code'): return problem('已取消 GitHub 授权。')
        config = self.config
        try:
            github,name,email,addresses=await self.identity(request.query['code'],flow.pop('verifier'),(flow.get('signup') or {}).get('email'))
        except AuthorizationFailed as exc:
            return problem(str(exc))
        except (ValueError,KeyError,TypeError):
            return problem('GitHub 返回的数据无效，请重新登录。',502)
        except (aiohttp.ClientError,asyncio.TimeoutError):
            return problem('暂时无法连接 GitHub，请稍后再试。',502)
        if config is not self.config or flow['expires'] <= time.monotonic():
            return problem('授权已过期，请重新登录。')
        if flow.get('signup') and flow['signup']['email']!=email:
            return problem('注册邮箱与 GitHub 验证邮箱不符。',403)
        ticket=secrets.token_urlsafe(32)
        flow.update(github=github,name=name,email=email,addresses=addresses,verified_until=time.monotonic()+TTL,csrf=secrets.token_urlsafe(32),attempts=0)
        self.flows[ticket]=flow
        return self.cookie(web.HTTPSeeOther(BASE+'/confirm',headers={'Referrer-Policy':'no-referrer'}),ticket)

    def accounts(self, flow):
        db=self.service.db
        linked=db.one('SELECT * FROM users WHERE github_id=?',(flow['github'],))
        existing=db.one('SELECT * FROM users WHERE email=?',(flow['email'],))
        return linked,existing

    def form(self,flow,error='',status=200):
        linked,existing=self.accounts(flow)
        svc=self.service
        target='桌面端 Harness' if flow['desktop'] else 'Togedoc'
        text='<p>继续登录'+target+'。GitHub 身份为 <strong>'+escape(flow['name'])+'</strong>。</p>'
        fields=''
        if flow.get('signup') and (linked or existing):
            return problem('账号已存在。请返回使用原账号登录。',409)
        if not linked:
            if not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',flow['email']) or len(flow['email'])>120:
                return problem('请先在 GitHub 验证主邮箱，然后重新登录。')
            text+='<p>'+escape(flow['email'])+'</p>'
            if existing:
                if existing['github_id'] or not existing['password']: return problem('该邮箱已关联其他登录身份，请使用原方式登录。',409)
                fields='<label>输入已有 Togedoc 账号的密码以绑定 GitHub<input required type="password" name="password" autocomplete="current-password"></label>'
            else:
                if svc.owner.registration_closed: return problem('目前已暂停新账号注册。',403)
                text+='<p>首次登录将创建 Togedoc 账号。</p>'
                if svc.owner.invite_only:
                    fields+='<label>注册邀请码<input required name="invite" maxlength="48"></label>'
                if svc.registration_mode=='legacy' and svc.email_codes.enabled:
                    fields+='<button formnovalidate name="action" value="send">发送邮箱验证码</button><label>邮箱验证码<input required name="emailCode" maxlength="6" inputmode="numeric" autocomplete="one-time-code"></label>'
        if svc.github_bound and not flow.get('signup') and ((linked and not linked['password']) or (not linked and not existing)):
            login_email=linked['email'] if linked else flow['email']
            text+='<p>为 '+escape(login_email)+' 设置 Togedoc 密码，以后可直接用邮箱登录。</p>'
            fields+='<label>设置 Togedoc 密码<input type="password" name="password" required minlength="8" maxlength="128" autocomplete="new-password"></label><label>确认密码<input type="password" name="confirmPassword" required maxlength="128" autocomplete="new-password"></label>'
        if error: text+='<p role="alert">'+escape(error)+'</p>'
        return page('使用 GitHub 登录',text+'<form method="post"><input type="hidden" name="csrf" value="'+flow['csrf']+'">'+fields+
                    '<button>确认并继续</button></form><a href="/">返回 Togedoc</a>',status)

    async def confirm(self, request):
        self.prune()
        ticket=request.cookies.get(COOKIE,'')
        flow=self.flows.get(ticket)
        if not flow or 'github' not in flow: return problem('授权已过期，请重新登录。')
        if request.method=='GET': return self.form(flow)
        client=self.service.limit_auth(request)
        if request.content_type!='application/x-www-form-urlencoded': return problem('登录表单格式无效。',415)
        if (request.content_length or 0)>8192: return problem('请求过大。',413)
        data=await request.post()
        if not secrets.compare_digest(flow['csrf'].encode(),str(data.get('csrf','')).encode()): return problem('登录请求无效。',403)
        linked,existing=self.accounts(flow)
        svc=self.service
        if not linked or flow.get('signup'):
            checked=self.form(flow)
            if checked.status!=200: return checked
        if (linked or existing or {}).get('disabled'): return problem('账号已停用。',403)
        if not linked and existing:
            flow['attempts']+=1
            if flow['attempts']>5:
                self.flows.pop(ticket,None)
                return problem('请重新开始 GitHub 登录。',429)
            try: valid=await svc.password_work(bcrypt.checkpw,str(data.get('password','')).encode()[:72],existing['password'].encode())
            except self.service_error as exc:
                flow['attempts']-=1
                return self.form(flow,exc.message,exc.status)
            if not valid: return self.form(flow,'Togedoc 密码不正确。',401)
        db=svc.db
        registering=not linked and not existing
        digest=svc.owner.invite_digest(data.get('invite',''))
        if registering and svc.registration_mode=='legacy' and svc.email_codes.enabled and data.get('action')=='send':
            if svc.owner.invite_only and not db.one('SELECT id FROM registration_invites WHERE digest=? AND used_by IS NULL AND revoked=0 AND expires>?',(digest,int(time.time()))):
                return self.form(flow,'请输入有效的注册邀请码。',403)
            try: await svc.email_codes.issue(flow['email'],client,self.fail)
            except self.service_error as e: return self.form(flow,e.message,e.status)
            return self.form(flow,'验证码已发送，有效期为 10 分钟。')
        password=None
        if svc.github_bound and (registering or (linked and not linked['password'])):
            if flow.get('signup'): password=flow['signup']['password']
            else:
                try: password=await self.new_password(data)
                except ValueError as exc: return self.form(flow,str(exc),400)
                except self.service_error as exc: return self.form(flow,exc.message,exc.status)
        if self.flows.get(ticket) is not flow or flow['expires']<=time.monotonic(): return problem('授权已使用或过期。')
        with db.transaction():
            current,matched=self.accounts(flow)
            if (current,matched)!=(linked,existing): return problem('账号状态已变化，请重新登录。',409)
            user=linked or existing
            if registering:
                if svc.owner.registration_closed: return problem('目前已暂停新账号注册。',403)
                if svc.registration_mode=='legacy' and svc.email_codes.enabled:
                    try: svc.email_codes.check(flow['email'],data.get('emailCode'),self.fail)
                    except self.service_error as e: return self.form(flow,e.message,e.status)
                prior=db.one('SELECT * FROM users WHERE id=?',(svc.user_id(request),))
                reuse=prior and prior['demo'] and not flow['desktop']
                key=prior['id'] if reuse else uid()
                if svc.owner.invite_only and not db.execute('UPDATE registration_invites SET used_by=? WHERE digest=? AND used_by IS NULL AND revoked=0 AND expires>?',(key,digest,int(time.time()))).rowcount:
                    return self.form(flow,'请输入有效且未使用的注册邀请码。',403)
                values=dict(email=flow['email'],name=flow['name'],github_id=flow['github'],demo=0)
                if password: values['password']=password
                if reuse: db.update('users',key,values)
                else:
                    db.insert('users',dict(id=key,created_at=now(),**values))
                    svc.create_team(key,flow['name']+'的团队',True)
                user=db.one('SELECT * FROM users WHERE id=?',(key,))
            elif not linked: db.update('users',existing['id'],{'github_id':flow['github']})
            elif password: db.update('users',user['id'],{'password':password})
        self.flows.pop(ticket,None)
        if registering: svc.email_codes.pending.pop(flow['email'],None)
        receipt=None
        if svc.github_bound and not svc.email_codes.enabled and flow['addresses']:
            if len(self.email_proofs)>=1024:
                del self.email_proofs[next(iter(self.email_proofs))]
            receipt=secrets.token_urlsafe(32)
            self.email_proofs[receipt]=dict(user=user['id'], github=flow['github'],
                addresses=flow['addresses'], expires=flow['verified_until'])
        return self.finish(user,flow['desktop'],flow['dest'],email_proof=receipt)

    def require_verified_email(self,request,user,email):
        key=request[SESSION_CLAIMS_KEY].get('email_proof')
        proof=self.email_proofs.get(key)
        if (not proof or proof['expires']<=time.monotonic() or proof['user']!=user['id']
                or proof['github']!=user.get('github_id')):
            self.fail(403,'请使用已绑定的 GitHub 账号重新登录，再在 10 分钟内修改邮箱')
        if email not in proof['addresses']:
            self.fail(403,'请先在已绑定的 GitHub 账号中验证新邮箱，然后重新使用 GitHub 登录')

    def finish(self,user,desktop,dest,*,email_proof=None):
        if desktop:
            code=secrets.token_hex(10).upper()
            self.grants[code]=dict(user=user['id'],epoch=user['session_epoch'],challenge=desktop,email_proof=email_proof,expires=time.monotonic()+120)
            result=page('回到 Harness 完成登录','<p>将以下一次性登录码粘贴到刚才发起登录的 Harness 窗口。登录码在 2 分钟内有效。</p><code>'+code+'</code>')
        else:
            result=web.HTTPSeeOther(dest)
            result.cookies.update(self.service.session(user,email_proof=email_proof).cookies)
        result.del_cookie(COOKIE,path=BASE)
        return result

    async def exchange(self, request):
        self.service.limit_auth(request)
        self.prune()
        data=await self.service.body(request)
        code=str(data.get('code','')).strip().upper()
        grant=self.grants.get(code)
        verifier=str(data.get('verifier',''))
        if not grant or not TOKEN.fullmatch(verifier) or not secrets.compare_digest(challenge(verifier),grant['challenge']):
            self.fail(401,'桌面登录码无效或已过期')
        self.grants.pop(code)
        user=self.service.db.one('SELECT * FROM users WHERE id=?',(grant['user'],))
        if not user or user['disabled'] or user['session_epoch']!=grant['epoch']: self.fail(403,'账号登录状态已变更')
        return self.service.session(user,email_proof=grant.get('email_proof'))
