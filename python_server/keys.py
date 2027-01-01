"""Typed aiohttp request storage keys shared across backend modules."""
from aiohttp import web

USER_KEY = web.RequestKey('user', dict)
SESSION_CLAIMS_KEY = web.RequestKey('session_claims', dict)
SESSION_KEY = web.RequestKey('session_key', str)
