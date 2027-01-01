import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { handleRequest } from './service.mjs';

const port = Number(process.env.PORT || 4173);
const server = createServer(async (req, res) => {
  const host = req.headers.host;
  const boundPort = server.address().port;
  if (![`127.0.0.1:${boundPort}`, `localhost:${boundPort}`].includes(host) || !req.url.startsWith('/')) {
    res.writeHead(403).end();
    return;
  }
  const origin = 'http://' + host;
  const controller = new AbortController();
  res.on('close', () => controller.abort());

  try {
    const data = ['GET', 'HEAD'].includes(req.method) ? {} : { body: Readable.toWeb(req), duplex: 'half' };
    const request = new Request(origin + req.url, {
      method: req.method,
      headers: req.headers,
      signal: controller.signal,
      ...data,
    });
    const response = await handleRequest(request, origin);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) {
      await pipeline(Readable.fromWeb(response.body), res);
    } else {
      res.end();
    }
  } catch {
    if (!res.headersSent && !res.destroyed) res.writeHead(400).end();
    else res.destroy();
  }
});

server.on('error', (err) => {
  if (err?.code === 'EADDRINUSE') {
    console.error(`端口 ${port} 已被占用，请通过 PORT 环境变量指定其他端口。`);
  } else {
    console.error('本地服务启动失败：', err?.message || err);
  }
  process.exit(1);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Togedoc Harness · http://127.0.0.1:${server.address().port}`);
});
