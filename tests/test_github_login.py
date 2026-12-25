import asyncio
import os
import threading
import re
import secrets
import tempfile
import unittest
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlsplit

from aiohttp.test_utils import TestClient, TestServer
from python_server.app import APIError, create_app
from python_server.github_login import BASE, GitHubLogin, challenge


class LoginTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        env = patch.dict(os.environ, {'REGISTRATION_MODE':'legacy', 'DATA_DIR': directory.name, 'DEMO_ENABLED':'false',
            'APP_ORIGIN':'http://localhost', 'COOKIE_SECURE':'false','REGISTRATION_EMAIL_VERIFY':'false'})
        env.start()
        self.addCleanup(env.stop)
        app=create_app()
        self.client=TestClient(TestServer(app))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)
        self.provider=next(r.handler.__self__ for r in app.router.routes() if r.resource.canonical==BASE+'/start')
        self.service=self.provider.service
        self.spoof=patch.object(GitHubLogin,'identity',new_callable=AsyncMock)
        self.identity=self.spoof.start()
        self.addCleanup(self.spoof.stop)
        self.email='test@example.invalid'
        self.identity.return_value=('1002','GitHub 用户',self.email,frozenset([self.email]))

    def enable(self):
        self.provider.configure({'clientId':'exampleid','clientSecret':secrets.token_hex(20)})

    async def begin(self, **params):
        result=await self.client.get(BASE+'/start',params=params,allow_redirects=False)
        self.assertEqual(result.status,302)
        redirect=urlsplit(result.headers['Location'])
        self.assertEqual(redirect.netloc,'github.com')
        query=parse_qs(redirect.query)
        self.assertEqual(query['scope'],['user:email'])
        self.assertEqual(query['code_challenge_method'],['S256'])
        callback=await self.client.get(BASE+'/callback',params={'state':query['state'][0],'code':'provider-code'},allow_redirects=False)
        self.assertEqual(callback.status,303)
        self.assertEqual(challenge(self.identity.await_args.args[1]),query['code_challenge'][0])
        return await self.client.get(BASE+'/confirm')

    async def confirm(self, page, **fields):
        csrf=re.search('name="csrf" value="([^"]+)"',await page.text())[1]
        return await self.client.post(BASE+'/confirm',data={'csrf':csrf,**fields},allow_redirects=False)

    async def test_browser_invite_and_state(self):
        self.assertEqual((await self.client.get(BASE+'/start')).status,503)
        self.enable()
        self.assertTrue((await (await self.client.get('/api/health')).json())['githubLogin'])
        self.assertEqual((await self.client.get(BASE+'/callback?state=x&code=x')).status,400)
        self.identity.assert_not_called()
        owner=self.service.owner
        await owner.command('invite_only',{'enabled':True})
        invite=(await owner.command('generate_invite',{}))['code']
        page=await self.begin(next='/join/test')
        # A no-referrer policy makes browsers send Origin: null on this POST.
        self.assertEqual(page.headers.get('Referrer-Policy'),'same-origin')
        self.assertEqual((await self.confirm(page,csrf='wrong')).status,403)
        self.assertEqual((await self.confirm(page)).status,403)
        done=await self.confirm(page,invite=invite)
        self.assertEqual(done.headers.get('Location'),'/join/test')
        self.assertEqual(done.status,303)
        profile=await (await self.client.get('/api/me')).json()
        self.assertEqual(profile['user']['email'],self.email)
        self.assertEqual(len(profile['teams']),1)
        self.assertEqual((await self.confirm(page,invite=invite)).status,400)
        await self.client.post('/api/auth/logout',json={})
        await owner.command('registration_closed',{'enabled':True})
        self.identity.return_value=('1002','新名字','other@example.invalid',frozenset(['other@example.invalid']))
        done=await self.confirm(await self.begin(next='//elsewhere.test'))
        self.assertEqual(done.headers['Location'],'/')
        self.assertEqual((await (await self.client.get('/api/me')).json())['user']['id'],profile['user']['id'])
        self.identity.return_value=('1003','新用户','new@example.invalid',frozenset(['new@example.invalid']))
        self.assertEqual((await self.begin()).status,403)

    async def test_existing_account_and_desktop_handoff(self):
        self.enable()
        body={'email':self.email,'password':'a long fixture password','name':'原账号'}
        user=(await (await self.client.post('/api/auth/register',json=body)).json())['user']
        await self.client.post('/api/auth/logout',json={})
        verifier=secrets.token_urlsafe(32)
        page=await self.begin(desktop=challenge(verifier))
        self.assertIn('绑定 GitHub',await page.text())
        self.assertEqual((await self.confirm(page,password='incorrect')).status,401)
        done=await self.confirm(page,password=body['password'])
        code=re.search(r'<code>([A-F0-9]{20})</code>',await done.text())[1]
        self.assertEqual((await self.client.get('/api/me')).status,401)
        async def exchange(v):
            return await self.client.post(BASE+'/exchange',json={'code':code,'verifier':v})
        self.assertEqual((await exchange(secrets.token_urlsafe(32))).status,401)
        self.assertEqual((await (await exchange(verifier)).json())['user']['id'],user['id'])
        self.assertEqual((await exchange(verifier)).status,401)
        await self.service.owner.command('disable',{'id':user['id']})
        self.assertEqual((await self.confirm(await self.begin())).status,403)

    async def test_human_gate_github_only(self):
        self.enable()
        self.service.registration_mode='github'
        policy=(await (await self.client.get('/api/bootstrap')).json())['policy']
        self.assertTrue(policy['githubOnly'] and policy['humanVerification'])
        for route in ('register','demo','email-code','login'):
            self.assertEqual((await self.client.post('/api/auth/'+route,json={})).status,403)
        self.assertEqual((await self.client.get('/api/auth/human/email')).status,403)
        verifier=secrets.token_urlsafe(32)
        url=BASE+'/start?desktop='+challenge(verifier)
        form=await self.client.get(url,allow_redirects=False)
        self.assertEqual(form.status,200)
        def key(html): return re.search(r'name="challenge" value="([^"]+)"',html)[1]
        first=key(await form.text())
        media='/api/auth/human/github/'+first
        self.assertEqual((await (await self.client.get(media+'/image')).read())[:8],bytes.fromhex('89504e470d0a1a0a'))
        self.assertEqual((await (await self.client.get(media+'/audio')).read())[:4],b'RIFF')
        self.assertEqual((await self.client.get(media.replace('/github/', '/email/')+'/image')).status,404)
        wrong=await self.client.post(url,data={'challenge':first,'answer':'invalid'},allow_redirects=False)
        self.assertEqual(wrong.status,403)
        self.assertNotIn(first,self.service.human.pending)
        second=key(await wrong.text())
        answer=self.service.human.pending[second]['answer']
        another=TestClient(self.client.server)
        await another.start_server()
        try:
            self.assertEqual((await another.get('/api/auth/human/github/'+second+'/image')).status,404)
        finally:
            await another.session.close()
        result=await self.client.post(url,data={'challenge':second,'answer':answer},allow_redirects=False)
        self.assertEqual(result.status,303)
        self.assertNotIn(second,self.service.human.pending)
        query=parse_qs(urlsplit(result.headers['Location']).query)
        callback=await self.client.get(BASE+'/callback',params={'state':query['state'][0],'code':'test-code'},allow_redirects=False)
        self.assertEqual(callback.status,303)
        done=await self.confirm(await self.client.get(BASE+'/confirm'))
        grant=re.search(r'<code>([A-F0-9]{20})</code>',await done.text())[1]
        self.assertEqual((await self.client.post(BASE+'/exchange',json={'code':grant,'verifier':verifier})).status,200)
        self.assertEqual(self.service.db.one('SELECT count(*) n FROM users')['n'],1)

    async def test_verified_email_mode_requires_captcha_and_verified_address(self):
        self.service.registration_mode='github-and-email'
        self.service.email_codes.enabled=True
        with patch.dict(os.environ,{'SMTP_HOST':'','SMTP_PASSWORD':''}):
            self.assertEqual((await self.client.post('/api/auth/register',json={})).status,403)
        with patch.dict(os.environ,dict(SMTP_HOST='mail.invalid',SMTP_FROM='site@example.invalid',SMTP_USER='site',SMTP_PASSWORD='fixture')):
            data=dict(email=self.email,name='测试',password='test-long-password')
            route='/api/auth/email-code'
            with patch.object(self.service.email_codes,'send') as send:
                self.assertEqual((await self.client.post(route,json=data)).status,403)
                send.assert_not_called()
                key=(await (await self.client.get('/api/auth/human/email')).json())['id']
                proof={'challenge':key,'answer':self.service.human.pending[key]['answer']}
                self.assertEqual((await self.client.post(route,json={**data,**proof})).status,200)
                self.assertEqual((await self.client.post(route,json={**data,**proof})).status,403)
                self.assertEqual(send.call_count,1)
                self.assertEqual((await self.client.post('/api/auth/register',json=data)).status,400)
                self.assertEqual((await self.client.post('/api/auth/register',json={**data,'emailCode':send.call_args.args[1]})).status,200)

    async def hosted_proof(self, method, **params):
        url=BASE+'/start'
        params={'method':method,**params}
        form=await self.client.get(url,params=params,allow_redirects=False)
        self.assertEqual(form.status,200)
        key=re.search('name="challenge" value="([^"]+)"',await form.text())[1]
        return params,{'challenge':key,'answer':self.service.human.pending[key]['answer']}

    async def bound_oauth(self, method, fields=None, **query):
        params,proof=await self.hosted_proof(method,**query)
        start=await self.client.post(BASE+'/start',params=params,data={**proof,**(fields or {})},allow_redirects=False)
        self.assertEqual(start.status,303)
        location=urlsplit(start.headers['Location'])
        self.assertEqual(location.netloc,'github.com')
        state=parse_qs(location.query)['state'][0]
        return await self.client.get(BASE+'/callback',params={'state':state,'code':'provider-code'},allow_redirects=False)

    async def password_login(self, password):
        result=await self.client.get('/api/auth/human/login')
        key=(await result.json())['id']
        data={'email':self.email.upper(),'password':password,'challenge':key,'answer':self.service.human.pending[key]['answer']}
        return await self.client.post('/api/auth/login',json=data), data

    async def test_bound_email_first_verifies_identity_and_every_login(self):
        self.enable()
        self.service.registration_mode='github-bound'
        password='correct-fixture-password'
        data={'email':self.email,'password':password,'confirmPassword':password}
        self.assertEqual((await self.client.post('/api/auth/register',json=data)).status,403)
        self.assertEqual((await self.client.post(BASE+'/start?method=signup',data=data)).status,403)
        self.identity.return_value=('1002','测试','different@example.invalid',frozenset(['different@example.invalid']))
        self.assertEqual((await self.bound_oauth('signup',data)).status,403)
        self.assertEqual(self.service.db.one('SELECT count(*) n FROM users')['n'],0)
        self.identity.return_value=('1002','测试',self.email,frozenset([self.email]))
        self.assertEqual((await self.bound_oauth('signup',data)).status,303)
        self.assertEqual(self.identity.await_args.args[2],self.email)
        self.assertEqual(self.service.db.one('SELECT count(*) n FROM users')['n'],0)
        page=await self.client.get(BASE+'/confirm')
        self.assertEqual((await self.confirm(page)).status,303)
        user=self.service.db.one('SELECT * FROM users WHERE email=?',(self.email,))
        self.assertEqual(user['github_id'],'1002')
        self.assertNotEqual(user['password'],password)
        await self.client.post('/api/auth/logout',json={})
        self.assertEqual((await self.client.post('/api/auth/login',json=data)).status,403)
        wrong,_=await self.password_login('incorrect-password')
        self.assertEqual(wrong.status,401)
        calls=self.identity.await_count
        logged,used=await self.password_login(password)
        self.assertEqual((await logged.json())['user']['id'],user['id'])
        self.assertEqual(self.identity.await_count,calls)
        self.assertEqual((await self.client.post('/api/auth/login',json=used)).status,403)
        # Registering again cannot overwrite an existing password.
        duplicate={**data,'password':'other-password','confirmPassword':'other-password'}
        self.assertEqual((await self.bound_oauth('signup',duplicate)).status,303)
        self.assertEqual((await self.client.get(BASE+'/confirm')).status,409)
        self.assertEqual(self.service.db.one('SELECT password FROM users')['password'],user['password'])

    async def test_bound_github_first_and_desktop_password_handoff(self):
        self.enable()
        self.service.registration_mode='github-bound'
        password='another-fixture-password'
        self.assertEqual((await self.bound_oauth('github')).status,303)
        page=await self.client.get(BASE+'/confirm')
        self.assertIn('设置 Togedoc 密码',await page.text())
        self.assertEqual((await self.confirm(page)).status,400)
        self.assertEqual((await self.confirm(page,password=password,confirmPassword=password)).status,303)
        original=self.service.db.one('SELECT * FROM users WHERE email=?',(self.email,))
        # Existing GitHub-only accounts can set their first password after fresh OAuth.
        self.service.db.update('users',original['id'],{'password':None})
        self.assertEqual((await self.password_login(password))[0].status,401)
        await self.bound_oauth('github')
        done=await self.confirm(await self.client.get(BASE+'/confirm'),password=password,confirmPassword=password)
        self.assertEqual(done.status,303)
        self.assertEqual(self.service.db.one('SELECT count(*) n FROM users')['n'],1)
        verifier=secrets.token_urlsafe(32)
        params,proof=await self.hosted_proof('login',desktop=challenge(verifier))
        before=self.identity.await_count
        done=await self.client.post(BASE+'/start',params=params,data={**proof,'email':self.email,'password':password},allow_redirects=False)
        self.assertEqual(done.status,200)
        grant=re.search(r'<code>([A-F0-9]{20})</code>',await done.text())[1]
        result=await self.client.post(BASE+'/exchange',json={'code':grant,'verifier':verifier})
        self.assertEqual((await result.json())['user']['id'],original['id'])
        self.assertEqual(self.identity.await_count,before)
        await self.service.owner.command('disable',{'id':original['id']})
        self.assertEqual((await self.password_login(password))[0].status,403)

    async def test_bound_profile_email_requires_recent_proof_in_this_session(self):
        self.enable()
        self.service.registration_mode='github-bound'
        alternate='alternate@example.invalid'
        self.identity.return_value=('1002','用户',self.email,{self.email,alternate})
        password='profile-fixture-password'
        await self.bound_oauth('github')
        await self.confirm(await self.client.get(BASE+'/confirm'),password=password,confirmPassword=password)
        profile='/api/me/profile'
        async def change(address):
            return await self.client.post(profile,json={'email':address,'password':password})
        self.assertTrue((await (await self.client.get(profile)).json())['githubEmailVerification'])
        self.assertEqual((await change('unverified@example.invalid')).status,403)
        self.assertEqual((await self.password_login(password))[0].status,200)
        self.assertEqual((await change(alternate)).status,403)
        self.assertEqual((await self.client.post(profile,json={'name':'新名字'})).status,200)
        verifier=secrets.token_urlsafe(32)
        await self.bound_oauth('github',desktop=challenge(verifier))
        grant_page=await self.confirm(await self.client.get(BASE+'/confirm'))
        grant=re.search(r'<code>([A-F0-9]{20})</code>',await grant_page.text())[1]
        exchange=await self.client.post(BASE+'/exchange',json={'code':grant,'verifier':verifier})
        self.assertEqual(exchange.status,200)
        self.assertEqual((await change(alternate)).status,200)
        self.assertEqual((await change(self.email)).status,403)
        await self.bound_oauth('github')
        await self.confirm(await self.client.get(BASE+'/confirm'))
        for entry in self.provider.email_proofs.values(): entry['expires']=0
        self.assertEqual((await change(self.email)).status,403)
        self.assertEqual((await (await self.client.get(profile)).json())['user']['email'],alternate)
        await self.bound_oauth('github')
        await self.confirm(await self.client.get(BASE+'/confirm'))
        self.assertEqual(len(self.provider.email_proofs),1)
        self.assertEqual((await self.client.post('/api/auth/logout')).status,200)
        self.assertFalse(self.provider.email_proofs)

    async def test_password_work_is_bounded_even_if_caller_disconnects(self):
        release=threading.Event()
        started=threading.Event()
        lock=threading.Lock()
        concurrent=0
        maximum=0
        def job():
            nonlocal concurrent,maximum
            with lock:
                concurrent+=1
                maximum=max(maximum,concurrent)
                if concurrent==2: started.set()
            try: release.wait(3)
            finally:
                with lock: concurrent-=1
        tasks=[asyncio.create_task(self.service.password_work(job)) for _ in range(6)]
        try:
            self.assertTrue(await asyncio.to_thread(started.wait,2))
            tasks[0].cancel()
            await asyncio.gather(tasks[0],return_exceptions=True)
            with self.assertRaises(APIError) as busy:
                await self.service.password_work(lambda:None)
            self.assertEqual(busy.exception.status,429)
            self.assertEqual((await self.client.get('/api/health')).status,200)
        finally:
            release.set()
            await asyncio.gather(*tasks,return_exceptions=True)
        self.assertEqual(maximum,2)
        self.assertEqual(await self.service.password_work(lambda:7),7)

    async def test_auth_request_policy(self):
        self.assertEqual((await self.client.post('/api/auth/logout',json={},headers={'Origin':'http://localhost'})).status,200)
        self.assertEqual((await self.client.post('/api/auth/logout',json={},headers={'Origin':'https://other.example.invalid'})).status,403)
        self.assertEqual((await self.client.post('/api/auth/login',json={'padding':'x'*8200})).status,413)

    async def test_registration_email_policy(self):
        self.enable()
        self.identity.return_value=('1002','GitHub 用户','',frozenset())
        self.assertEqual((await self.begin()).status,400)
        self.identity.return_value=('1002','GitHub 用户',self.email,frozenset([self.email]))
        self.service.email_codes.enabled=True
        page=await self.begin()
        with patch.object(self.service.email_codes,'send') as deliver:
            self.assertEqual((await self.confirm(page,action='send')).status,200)
            code=deliver.call_args.args[1]
        self.assertEqual((await self.confirm(page,emailCode='')).status,400)
        self.assertEqual((await self.confirm(page,emailCode=code)).status,303)
