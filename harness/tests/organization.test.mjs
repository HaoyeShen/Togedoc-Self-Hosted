import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

const workspace = await mkdtemp(join(tmpdir(), 'harness-test-'));
process.env.TOGEDOC_TEAM_STATE_DIR = workspace;
delete process.env.TOGEDOC_TEAM_ORIGIN;
const { teamRequest } = await import('../team-service.mjs');
const { normalizeOrigin } = await import('../team-origin.mjs');
const servers = [];

after(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
  await rm(workspace, {recursive:true, force:true});
});

async function site({redirect, selfHosted = true} = {}) {
  const requests = [];
  const server = createServer((req,res) => {
    requests.push({url:req.url, cookie:req.headers.cookie || ''});
    if (redirect) return res.writeHead(302, {location:redirect}).end();
    res.setHeader('Content-Type','application/json');
    if (req.url === '/api/health') return res.end(JSON.stringify({ok:true,selfHosted}));
    if (req.url === '/api/auth/login') {
      res.setHeader('Set-Cookie','togedoc_session=isolated; Max-Age=600; HttpOnly; Path=/');
      return res.end('{}');
    }
    if (req.url === '/api/me') return res.end(JSON.stringify({user:{id:'one'},teams:[]}));
    res.writeHead(404).end('{}');
  });
  servers.push(server);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {origin:'http://127.0.0.1:' + server.address().port, requests};
}

test('only explicit HTTPS origins and loopback development URLs are accepted', () => {
  assert.equal(normalizeOrigin('https://EXAMPLE.org:443/'),'https://example.org');
  assert.equal(normalizeOrigin('http://[::1]:5180'),'http://[::1]:5180');
  for (const input of ['ftp://example.org', 'http://example.org', '', 'https://user@host',
    'https://user:key@host', 'https://example.org/sub', 'https://example.org?query',
    'https://example.org#fragment', 'https://host:0','//host','http://localhost.other.test']) {
    assert.throws(() => normalizeOrigin(input), {status:400});
  }
});

test('offline startup, connection validation, site isolation and reset', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => { throw Error('Unexpected startup request'); };
  try {
    assert.deepEqual(await teamRequest({action:'server.info'}),{origin:'',locked:false});
    await assert.rejects(teamRequest({action:'policy'}), {status:401});
  } finally { globalThis.fetch = realFetch; }

  const a = await site();
  const b = await site();
  const redirect = await site({redirect: b.origin + '/api/health'});
  const unsupported = await site({selfHosted:false});
  const connect = address => teamRequest({action:'server.connect', address});
  await assert.rejects(connect(unsupported.origin), {status:400});
  await assert.rejects(connect(redirect.origin));
  assert.equal(b.requests.length, 0);
  await connect(a.origin);
  const saved = JSON.parse(await readFile(join(workspace,'server.json'),'utf8'));
  assert.deepEqual(saved,{origin:a.origin});
  const {session} = await teamRequest({action:'login',origin:a.origin});
  assert.equal(a.requests.at(-1).cookie, 'togedoc_session=isolated');
  await assert.rejects(teamRequest({action:'server.connect',address:b.origin},session),{status:403});
  await connect(b.origin);
  await assert.rejects(teamRequest({action:'login',origin:a.origin}),{status:409});
  await assert.rejects(teamRequest({action:'me',origin:b.origin},session),{status:401});
  assert.deepEqual(b.requests,[{url:'/api/health',cookie:''}]);
  await teamRequest({action:'server.clear'});
  await assert.rejects(readFile(join(workspace,'server.json')),{code:'ENOENT'});
  assert.equal((await teamRequest({action:'server.info'})).origin,'');
});

test('an administrator can pin this client to the local organization', () => {
  const service = new URL('../team-service.mjs',import.meta.url).href;
  execFileSync(process.execPath, ['--input-type=module', '-e',
    'import assert from "node:assert/strict";import {teamRequest} from ' + JSON.stringify(service) + ';' +
    'assert.deepEqual(await teamRequest({action:"server.info"}),{locked:true,origin:"https://docs.example.org"});' +
    'await assert.rejects(teamRequest({action:"server.clear"}),{status:403});' +
    'await assert.rejects(teamRequest({action:"server.connect",address:"https://other.example.org"}),{status:403});',
  ],{env:{...process.env,TOGEDOC_TEAM_ORIGIN:'https://docs.example.org'}});
});
