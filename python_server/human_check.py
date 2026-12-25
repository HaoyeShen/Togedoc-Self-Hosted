"""Short-lived, one-use registration challenges bound to the requesting browser."""
import asyncio
from collections import deque
import hmac
import secrets
import time
from aiohttp import web

BASE = '/api/auth/human'
TTL = 300


class HumanCheck:
    def __init__(self, service):
        self.service = service
        self.pending = {}
        self.issued = deque()
        self.render_slots = asyncio.Semaphore(2)

    def issue(self, request, purpose):
        ip = self.service.limit_auth(request)
        now = time.monotonic()
        while self.issued and self.issued[0][0] <= now - TTL:
            self.issued.popleft()
        if len(self.issued) >= 240 or sum(client == ip for _, client in self.issued) >= 18:
            raise web.HTTPTooManyRequests(text='验证请求较多，请稍后重试。', headers={'Retry-After':str(TTL)})
        self.issued.append((now, ip))
        self.pending = {k:v for k,v in self.pending.items() if v['expires'] > now}
        key = secrets.token_urlsafe(24)
        binding = secrets.token_urlsafe(32)
        self.pending[key] = dict(binding=binding, answer=f'{secrets.randbelow(1000000):06}',
                                 purpose=purpose, expires=now+TTL, media={})
        return key, binding

    def bind(self, result, purpose, binding):
        result.set_cookie('togedoc_human_'+purpose, binding, max_age=TTL, path='/api/auth',
                          httponly=True, secure=self.service.github.origin.startswith('https://'), samesite='Lax')
        result.headers['Cache-Control'] = 'no-store'
        return result

    def lookup(self, request, key, purpose):
        item = self.pending.get(key) if isinstance(key,str) and len(key)==32 else None
        if item and item['purpose']==purpose and item['expires']>time.monotonic():
            cookie=request.cookies.get('togedoc_human_'+purpose,'')
            if hmac.compare_digest(cookie.encode(),item['binding'].encode()):
                return item

    def consume(self, request, key, answer, purpose):
        item = self.lookup(request, key, purpose)
        if not item: return False
        del self.pending[key]
        return isinstance(answer,str) and hmac.compare_digest(answer.strip().encode(), item['answer'].encode())

    async def email(self, request):
        if not self.service.verified_email_open or self.service.owner.registration_closed:
            raise web.HTTPForbidden()
        key, binding = self.issue(request, 'email')
        return self.bind(web.json_response({'id':key}), 'email', binding)

    async def signup(self, request):
        if self.service.registration_mode != 'local' or self.service.email_codes.enabled or self.service.owner.registration_closed:
            raise web.HTTPForbidden()
        key, binding = self.issue(request, 'signup')
        return self.bind(web.json_response({'id': key}), 'signup', binding)

    async def login(self, request):
        if not (self.service.github_bound or self.service.registration_mode == 'local'):
            raise web.HTTPForbidden()
        key,binding=self.issue(request,'login')
        return self.bind(web.json_response({'id':key}), 'login', binding)

    @staticmethod
    def render(kind, answer):
        if kind=='image':
            from captcha.image import ImageCaptcha
            return ImageCaptcha(width=230,height=75).generate(answer).read()
        from captcha.audio import AudioCaptcha
        return bytes(AudioCaptcha().generate(answer))

    async def media(self, request):
        key, purpose, kind = (request.match_info[k] for k in ('id','purpose','kind'))
        item = self.lookup(request,key,purpose)
        if not item: raise web.HTTPNotFound()
        self.service.limit_auth(request)
        async with self.render_slots:
            if kind not in item['media']:
                item['media'][kind] = await asyncio.to_thread(self.render, kind, item['answer'])
        return web.Response(body=item['media'][kind], content_type='image/png' if kind=='image' else 'audio/wav',
                            headers={'Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin'})
