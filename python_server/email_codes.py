"""Single-process registration challenges. SMTP credentials are server-side only."""
import asyncio
import hashlib
import hmac
import os
import secrets
import smtplib
import ssl
import time
from collections import deque
from email.message import EmailMessage


class EmailCodes:
    def __init__(self):
        self.enabled = os.getenv('REGISTRATION_EMAIL_VERIFY') == 'true'
        self.key = secrets.token_bytes(32)
        self.pending = {}
        self.sends = deque()

    def digest(self, email, code):
        return hmac.new(self.key, (email + ':' + code).encode(), hashlib.sha256).digest()

    async def issue(self, email, client, fail, *, subject=None):
        subject = subject or email
        now = time.monotonic()
        while self.sends and self.sends[0][0] <= now - 3600:
            self.sends.popleft()
        if len(self.sends) >= 200 or sum(ip == client for _, ip, _ in self.sends) >= 15:
            fail(429, '发送次数过多，请稍后重试')
        recent = [t for t, _, addr in self.sends if addr == email]
        if recent and (now - recent[-1] < 60 or len(recent) >= 6):
            fail(429, '邮箱发送频繁，请稍后再试')
        self.sends.append((now, client, email))
        self.pending = {k: v for k, v in self.pending.items() if v[0] > now}
        code = f'{secrets.randbelow(1000000):06}'
        challenge = [now + 600, self.digest(subject, code), 5]
        self.pending[subject] = challenge
        try:
            await asyncio.to_thread(self.send, email, code)
        except (OSError, smtplib.SMTPException, ValueError, KeyError):
            if self.pending.get(subject) is challenge:
                self.pending.pop(subject)
            fail(503, '验证码发送失败，请稍后重试或联系管理员')

    def check(self, email, code, fail):
        item = self.pending.get(email)
        if not item or time.monotonic() >= item[0] or item[2] <= 0:
            fail(400, '请重新获取邮箱验证码')
        if not isinstance(code, str) or len(code) != 6 or not hmac.compare_digest(item[1], self.digest(email, code)):
            item[2] -= 1
            fail(400, '邮箱验证码不正确')

    @staticmethod
    def send(email, code):
        msg = EmailMessage()
        msg['From'] = os.environ['SMTP_FROM']
        msg['To'] = email
        msg['Subject'] = 'Togedoc 邮箱验证码'
        msg.set_content(f'你的 Togedoc 邮箱验证码是 {code}，10 分钟内有效。')
        host = os.environ['SMTP_HOST']
        port = int(os.getenv('SMTP_PORT', '465'))
        context = ssl.create_default_context()
        connection = (smtplib.SMTP_SSL(host, port, context=context, timeout=10) if port == 465
                      else smtplib.SMTP(host, port, timeout=10))
        with connection as smtp:
            if port != 465:
                smtp.starttls(context=context)
            smtp.login(os.environ['SMTP_USER'], os.environ['SMTP_PASSWORD'])
            smtp.send_message(msg)
