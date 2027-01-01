import { teamRequest } from './team-service.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { attachAgent, collectAgentTurn, nativeAgent } from './agent/transport.mjs';
import { apiUrl } from './public/api-url.mjs';
const requestLimit = 2 * 1024 * 1024;
const responseLimit = 8 * 1024 * 1024;
const officeLimit = 20 * 1024 * 1024;
const assets = new Map([
  ['/studio-controls.mjs', ['public/studio-controls.mjs','text/javascript; charset=utf-8']],
  ['/studio-controls.css', ['public/studio-controls.css','text/css; charset=utf-8']],
  ['/assets/studio-public-sans.woff2', ['public/assets/studio-public-sans.woff2','font/woff2']],
  ['/assets/studio-public-sans-OFL.txt', ['public/assets/studio-public-sans-OFL.txt','text/plain; charset=utf-8']],
  ['/studio-editors.css', ['public/studio-editors.css', 'text/css; charset=utf-8']],
  ['/studio-shell.css', ['public/studio-shell.css', 'text/css; charset=utf-8']],
  ['/studio-motion.css', ['public/studio-motion.css', 'text/css; charset=utf-8']],
  ['/katex/katex.min.css', ['node_modules/katex/dist/katex.min.css', 'text/css; charset=utf-8']],
  ['/workspace-motion.css',['public/workspace-motion.css','text/css; charset=utf-8']],
  ['/studio-polish.css',['public/studio-polish.css','text/css; charset=utf-8']],
  ['/button-hints.mjs',['public/button-hints.mjs','text/javascript; charset=utf-8']],
  ['/control-surfaces.css',['public/control-surfaces.css','text/css; charset=utf-8']],
  ['/text-menu.css',['public/text-menu.css','text/css; charset=utf-8']],
  ['/text-menu.mjs',['public/text-menu.mjs','text/javascript; charset=utf-8']],
  ['/assets/optimized/empty-studio.webp',['public/assets/optimized/empty-studio.webp','image/webp']],
  ['/assets/optimized/icon-board.webp',['public/assets/optimized/icon-board.webp','image/webp']],
  ['/assets/optimized/icon-folder.webp',['public/assets/optimized/icon-folder.webp','image/webp']],
  ['/assets/optimized/icon-mind.webp',['public/assets/optimized/icon-mind.webp','image/webp']],
  ['/assets/optimized/icon-python.webp',['public/assets/optimized/icon-python.webp','image/webp']],
  ['/assets/optimized/icon-sheet.webp',['public/assets/optimized/icon-sheet.webp','image/webp']],
  ['/assets/optimized/icon-slide.webp',['public/assets/optimized/icon-slide.webp','image/webp']],
  ['/assets/optimized/icon-word.webp',['public/assets/optimized/icon-word.webp','image/webp']],
  ['/assets/optimized/workspace-hero.webp',['public/assets/optimized/workspace-hero.webp','image/webp']],
  ['/assets/workspace-hero.jpg',['public/assets/workspace-hero.jpg','image/jpeg']],
  ['/assets/empty-studio.jpg',['public/assets/empty-studio.jpg','image/jpeg']],
  ['/assets/icon-word.jpg',['public/assets/icon-word.jpg','image/jpeg']],
  ['/assets/icon-sheet.jpg',['public/assets/icon-sheet.jpg','image/jpeg']],
  ['/assets/icon-slide.jpg',['public/assets/icon-slide.jpg','image/jpeg']],
  ['/assets/icon-mind.jpg',['public/assets/icon-mind.jpg','image/jpeg']],
  ['/assets/icon-board.jpg',['public/assets/icon-board.jpg','image/jpeg']],
  ['/assets/icon-python.jpg',['public/assets/icon-python.jpg','image/jpeg']],
  ['/assets/icon-folder.jpg',['public/assets/icon-folder.jpg','image/jpeg']],
  ['/', ['public/index.html', 'text/html; charset=utf-8']],
  ['/favicon.svg', ['public/favicon.svg', 'image/svg+xml']],
  ['/styles.css', ['public/styles.css', 'text/css; charset=utf-8']],
  ['/appearance.css', ['public/appearance.css', 'text/css; charset=utf-8']],
  ['/appearance.js', ['public/appearance.js', 'text/javascript; charset=utf-8']],
  ['/office.css', ['public/office.css', 'text/css; charset=utf-8']],
  ['/python-runtime.js', ['public/python-runtime.js', 'text/javascript; charset=utf-8']],
  ['/office.bundle.js', ['public/office.bundle.js', 'text/javascript; charset=utf-8']],
  ['/office-window.html', ['public/office-window.html', 'text/html; charset=utf-8']],
  ['/office-window.bundle.js', ['public/office-window.bundle.js', 'text/javascript; charset=utf-8']],
  ['/model-key.mjs', ['public/model-key.mjs', 'text/javascript; charset=utf-8']],
  ['/api-url.mjs', ['public/api-url.mjs', 'text/javascript; charset=utf-8']],
  ['/app.js', ['public/app.js', 'text/javascript; charset=utf-8']],
  ['/agent-contract.mjs', ['agent/contract.mjs', 'text/javascript; charset=utf-8']],
  ['/document-agent.mjs', ['public/document-agent.mjs', 'text/javascript; charset=utf-8']],
  ['/markdown-it.js', ['node_modules/markdown-it/dist/markdown-it.min.js', 'text/javascript; charset=utf-8']],
]);
for (const weight of [400, 500, 600]) {
  assets.set(`/dm-sans-${weight}.woff2`, [`node_modules/@fontsource/dm-sans/files/dm-sans-latin-${weight}-normal.woff2`, 'font/woff2']);
}
// Keep formula fonts offline and restrict requests to the faces shipped by KaTeX.
for (const face of [
  'AMS-Regular', 'Caligraphic-Bold', 'Caligraphic-Regular', 'Fraktur-Bold', 'Fraktur-Regular',
  'Main-Bold', 'Main-BoldItalic', 'Main-Italic', 'Main-Regular', 'Math-BoldItalic', 'Math-Italic',
  'SansSerif-Bold', 'SansSerif-Italic', 'SansSerif-Regular', 'Script-Regular', 'Size1-Regular',
  'Size2-Regular', 'Size3-Regular', 'Size4-Regular', 'Typewriter-Regular',
]) {
  const name = 'KaTeX_' + face + '.woff2';
  assets.set('/katex/fonts/' + name, ['node_modules/katex/dist/fonts/' + name, 'font/woff2']);
}
const commonHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; media-src 'self' data:; style-src 'self'; style-src-attr 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
const protocols = {
  openai: '/chat/completions',
  anthropic: '/messages',
  custom: '',
};

class RequestError extends Error {}

function endpoint(config) {
  if (!config || !Object.hasOwn(protocols, config.provider)) throw new RequestError('请选择支持的接口协议。');
  try {
    return apiUrl(config.baseUrl, config.provider);
  } catch {
    throw new RequestError('请输入有效的本机端口、HTTP 或 HTTPS 接口地址。');
  }
}

function upstreamHeaders(provider, token) {
  const headers = {};
  if (provider === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
    if (token) headers['x-api-key'] = token;
  } else if (token) {
    headers.Authorization = 'Bearer ' + token;
  }
  return headers;
}

function buildRequest(config, messages, test) {
  const { provider } = config;
  const url = endpoint(config);
  const suffix = protocols[provider];
  if (suffix) {
    const path = url.pathname.replace(/\/+$/, '');
    url.pathname = path.endsWith(suffix) ? path : path + suffix;
  }

  const model = String(config.model ?? '').trim();
  const system = test ? '' : String(config.system ?? '').trim();
  const token = String(config.apiKey ?? '').trim();
  if (!model && provider !== 'custom') throw new RequestError('请选择模型。');

  const headers = { ...upstreamHeaders(provider, token), 'Content-Type': 'application/json' };
  let body;
  const stream = !test && provider !== 'custom' && config.stream === true;
  if (provider === 'custom') {
    const variables = { model, system, prompt: messages.at(-1).content, messages };
    try {
      body = substitute(JSON.parse(config.template), variables);
    } catch {
      throw new RequestError('自定义请求体必须是有效的 JSON。');
    }
    if (body === null || typeof body !== 'object') throw new RequestError('自定义请求体必须是 JSON 对象或数组。');
  } else {
    body = { model, messages, stream };
    const maxTokens = Number(config.maxTokens);
    if (test) {
      if (provider === 'anthropic') body.max_tokens = 32;
    } else {
      if (Number.isInteger(maxTokens) && maxTokens > 0) {
        const field = provider === 'openai' && config.tokenParam === 'max_completion_tokens'
          ? 'max_completion_tokens' : 'max_tokens';
        body[field] = maxTokens;
      }
      if (typeof config.temperature === 'number' && config.temperature >= 0 && config.temperature <= 2) {
        body.temperature = provider === 'anthropic' ? Math.min(config.temperature, 1) : config.temperature;
      }
      if (stream && provider === 'openai' && config.includeUsage) {
        body.stream_options = { include_usage: true };
      }
    }
    if (provider === 'anthropic') {
      body.max_tokens ??= 1024;
      if (!test && config.thinkingMode === 'adaptive') {
        body.thinking = { type: 'adaptive' };
        delete body.temperature;
      }
      if (system) body.system = system;
    } else if (system) {
      body.messages = [{ role: 'system', content: system }, ...messages];
    }
  }
  return { url, headers, body, token, stream, provider, model };
}

function substitute(value, variables) {
  if (typeof value === 'string') {
    const exact = value.match(/^\{\{(model|system|prompt|messages)\}\}$/);
    if (exact) return variables[exact[1]];
    return value.replace(/\{\{(model|system|prompt|messages)\}\}/g, (_, name) => {
      const replacement = variables[name];
      return typeof replacement === 'string' ? replacement : JSON.stringify(replacement);
    });
  }
  if (Array.isArray(value)) return value.map(item => substitute(item, variables));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, substitute(item, variables)]));
  }
  return value;
}

async function readBuffer(source, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of source) {
    size += chunk.length;
    if (size > limit) throw new RequestError('请求或响应的数据量超出上限。');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function readBody(source, limit) {
  return (await readBuffer(source, limit)).toString('utf8');
}

async function* readEvents(source) {
  const decoder = new TextDecoder();
  let buffer = '';
  let data = [];

  function parseLine(line) {
    if (!line) {
      if (!data.length) return;
      const event = data.join('\n');
      data = [];
      return event;
    }
    if (line === 'data') data.push('');
    if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }

  for await (const chunk of source) {
    buffer += decoder.decode(chunk, { stream: true });
    let index = buffer.search(/[\r\n]/);
    while (index >= 0 && !(buffer[index] === '\r' && index === buffer.length - 1)) {
      const event = parseLine(buffer.slice(0, index));
      const width = buffer.slice(index, index + 2) === '\r\n' ? 2 : 1;
      buffer = buffer.slice(index + width);
      if (event !== undefined) yield event;
      index = buffer.search(/[\r\n]/);
    }
    if (buffer.length + data.reduce((length, line) => length + line.length, 0) > responseLimit) {
      throw new RequestError('上游返回的流式事件过大。');
    }
  }
  buffer += decoder.decode();
  if (buffer) {
    const event = parseLine(buffer.replace(/\r$/, ''));
    if (event !== undefined) yield event;
  }
  if (data.length) yield data.join('\n');
}

function usageFields(data) {
  const usage = {};
  const input = data?.prompt_tokens ?? data?.input_tokens;
  const output = data?.completion_tokens ?? data?.output_tokens;
  if (Number.isFinite(input)) usage.input = input;
  if (Number.isFinite(output)) usage.output = output;
  if (Number.isFinite(data?.total_tokens)) usage.total = data.total_tokens;
  return usage;
}

function textContent(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.filter(item => item?.type === 'text' && typeof item.text === 'string')
    .map(item => item.text).join('');
  return '';
}

function atPath(data, path) {
  return String(path || '').trim().split('.').filter(Boolean).reduce(
    (value, part) => value != null && Object.hasOwn(value, part) ? value[part] : undefined, data);
}

function thinkingText(delta) {
  const plain = delta?.reasoning_content || delta?.reasoning || delta?.thinking;
  if (typeof plain === 'string' && plain) return plain;
  if (Array.isArray(delta?.reasoning_details)) {
    return delta.reasoning_details.map(item => item?.text ?? item?.summary ?? '').filter(text => typeof text === 'string').join('');
  }
  return '';
}

function thinkingBlocks(blocks) {
  if (!Array.isArray(blocks)) return '';
  return blocks.filter(block => block?.type === 'thinking').map(block => thinkingText(block)).join('\n\n');
}

// Some compatible endpoints include a leading <think> block in output text.
function splitInlineThinking(sendText, sendThinking) {
  const opening = '<think>';
  const closing = '</think>';
  let stage = 'start';
  let buffer = '';

  return {
    async append(text) {
      if (!text) return;
      if (stage === 'answer') return sendText(text);
      buffer += text;
      if (stage === 'start') {
        const first = buffer.trimStart().toLowerCase();
        if (opening.startsWith(first) && opening !== first && buffer.length < 256) return;
        if (!first.startsWith(opening)) {
          stage = 'answer';
          return sendText(buffer);
        }
        buffer = buffer.trimStart().slice(opening.length);
        stage = 'thinking';
      }
      const lower = buffer.toLowerCase();
      const end = lower.indexOf(closing);
      if (end >= 0) {
        stage = 'answer';
        await sendThinking(buffer.slice(0, end));
        return sendText(buffer.slice(end + closing.length));
      }
      let pending = Math.min(buffer.length, closing.length - 1);
      while (pending && !closing.startsWith(lower.slice(-pending))) pending--;
      await sendThinking(buffer.slice(0, buffer.length - pending));
      buffer = pending ? buffer.slice(-pending) : '';
    },
    async flush() {
      if (stage === 'start') await sendText(buffer);
      if (stage === 'thinking') await sendThinking(buffer);
    },
  };
}

function responseContent(data, provider, path) {
  if (provider === 'openai') {
    const message = data?.choices?.[0]?.message;
    return textContent(message?.content) || textContent(message?.refusal);
  }
  if (provider === 'anthropic') return textContent(data?.content);
  const value = atPath(data, path);
  if (value == null) throw new RequestError('响应中找不到配置的文本路径。');
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

function upstreamError(data, fallback) {
  const detail = data?.error?.message ?? data?.error?.detail ?? data?.error ?? data?.message;
  return typeof detail === 'string' && detail.trim() ? detail.trim() : fallback;
}

function parseJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    if (fallback !== undefined) return fallback;
    throw new RequestError('上游响应不是有效的 JSON。请核对接口协议与地址。');
  }
}

function modelEndpoints(base, config) {
  const path = base.pathname.replace(/\/+$/, '');
  if (config.modelsPath) {
    const url = new URL(config.modelsPath, base.origin);
    if (url.origin !== base.origin || url.username || url.password || url.hash) {
      throw new RequestError('模型列表地址必须与 API 地址使用相同的协议、主机和端口。');
    }
    return [{ url }];
  }
  const suffix = protocols[config.provider];
  const prefix = suffix && path.endsWith(suffix) ? path.slice(0, -suffix.length) : path;
  const folders = config.provider === 'custom' ? [path.replace(/\/[^/]*$/, ''), '/v1', ''] : [prefix];
  if (config.provider !== 'custom' && !prefix) folders.push('/v1');
  const shorthand = !String(config.baseUrl).includes('://');
  if (shorthand && prefix === '/v1') folders.push('');
  return [...new Set(folders)].map(folder => {
    const url = new URL(base);
    url.pathname = folder + '/models';
    const resolved = new URL(base);
    resolved.pathname = folder || '/';
    return { url, resolved: folder !== prefix && config.provider !== 'custom' ? resolved.href : undefined };
  });
}

function modelsIn(data) {
  const list = [data, data?.data, data?.models, data?.data?.models].find(Array.isArray);
  if (!list) throw new RequestError('模型列表响应中没有可识别的模型数组。');
  return list.flatMap(item => {
    const id = typeof item === 'string' ? item : (item?.id ?? item?.model ?? item?.name);
    if (typeof id !== 'string' || !id.trim()) return [];
    const label = item?.display_name ?? item?.name;
    return [{ id: id.trim(), label: typeof label === 'string' ? label : id.trim() }];
  });
}

async function discoverModels(config, requestSignal) {
  const deadline = AbortSignal.timeout(12000);
  const signal = AbortSignal.any([requestSignal, deadline]);
  try {
    const base = endpoint(config);
    const headers = upstreamHeaders(config.provider, String(config.apiKey ?? '').trim());
    let problem = '该地址没有可用的模型列表接口。';
    for (const { url, resolved } of modelEndpoints(base, config)) {
      const models = new Map();
      const cursors = new Set();
      let usable = false;
      for (let page = 0; page < 20; page++) {
        const response = await fetch(url, { headers, signal, redirect: 'manual' });
        if (!response.ok) {
          await response.body?.cancel();
          if (response.status === 401 || response.status === 403) {
            throw new RequestError('模型列表鉴权失败（HTTP ' + response.status + '），请检查 API Key。');
          }
          problem = '模型列表接口返回 HTTP ' + response.status + '。';
          break;
        }
        const data = parseJson(await readBody(response.body, responseLimit), null);
        try {
          for (const model of modelsIn(data)) models.set(model.id, model);
          usable = true;
        } catch (error) {
          problem = error.message;
          break;
        }
        if (!data?.has_more || typeof data.last_id !== 'string' || cursors.has(data.last_id)) break;
        cursors.add(data.last_id);
        url.searchParams.set('after_id', data.last_id);
      }
      if (usable) return { models: [...models.values()], baseUrl: resolved };
    }
    return { models: [], message: problem };
  } catch (error) {
    const message = deadline.aborted ? '读取模型列表超时。' : error instanceof RequestError
      ? error.message : '无法读取模型列表，请检查接口地址和网络。';
    return { models: [], message };
  }
}

async function run(params, clientSignal, emit) {
  const started = performance.now();
  const controller = new AbortController();
  const signal = AbortSignal.any([clientSignal, controller.signal]);
  let timeout;
  let token = '';
  let status;

  try {
    const { config, test, messages: input, agent: agentConfig } = params ?? {};
    if (!config || typeof config !== 'object') throw new RequestError('请先完成 API 配置。');
    const messages = test
      ? [{ role: 'user', content: 'Reply with only OK.' }]
      : (Array.isArray(input) ? input : [])
        .filter(item => item && ['user', 'assistant'].includes(item.role) &&
          typeof item.content === 'string' && item.content.trim())
        .map(({ role, content }) => ({ role, content }));
    if (!messages.length) throw new RequestError('请输入一条消息。');

    const request = buildRequest(config, messages, test);
    const agent = !test && nativeAgent(config, agentConfig);
    if (agent) attachAgent(request.body, request.provider, agent);
    const toolTurn = agent ? collectAgentTurn(request.provider) : null;
    token = request.token;
    const duration = Math.max(1, Math.min(600, Number(config.timeout) || 90));
    timeout = setTimeout(() => controller.abort(new Error('timeout')), duration * 1000);
    const queryNames = [...new Set(request.url.searchParams.keys())];
    const visibleUrl = request.url.origin + request.url.pathname +
      (queryNames.length ? '?' + queryNames.map(name => encodeURIComponent(name) + '=…').join('&') : '');
    await emit('request', { url: token ? visibleUrl.replaceAll(token, '••••') : visibleUrl, model: request.model, stream: request.stream });

    const response = await fetch(request.url, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal,
      redirect: 'manual',
    });
    status = response.status;
    await emit('headers', { status, requestId: response.headers.get('x-request-id') ?? response.headers.get('request-id') });
    if (status >= 300 && status < 400) {
      await response.body?.cancel();
      throw new RequestError('接口返回重定向。请填写最终的接口地址。');
    }
    if (!response.ok) {
      const raw = await readBody(response.body, responseLimit);
      const fallback = raw.trim() && !raw.trim().startsWith('<') ? raw.trim() : `上游接口返回 HTTP ${status}。`;
      throw new RequestError(upstreamError(parseJson(raw, null), fallback));
    }

    let usage = {};
    let finishReason;
    let receivedText = false;
    const sendText = async text => {
      if (!text) return;
      receivedText = true;
      await emit('delta', { text });
    };
    const sendThinking = async text => {
      if (typeof text === 'string' && text && !test) await emit('thinking', { text });
    };
    const splitter = request.provider === 'openai' ? splitInlineThinking(sendText, sendThinking) : null;
    if (response.headers.get('content-type')?.includes('text/event-stream')) {
      if (request.provider === 'custom') {
        await response.body?.cancel();
        throw new RequestError('自定义 JSON 协议需要返回标准 JSON。');
      }
      let done = false;
      let length = 0;
      for await (const event of readEvents(response.body)) {
        if (event === '[DONE]') {
          done = true;
          break;
        }
        length += event.length;
        if (length > responseLimit) throw new RequestError('流式响应的数据量超出上限。');
        const data = parseJson(event);
        if (data?.error || data?.type === 'error') throw new RequestError(upstreamError(data, '上游停止了生成。'));
        for (const part of toolTurn?.event(data) ?? []) await emit('tool_delta', part);
        if (request.provider === 'anthropic') {
          if (data.type === 'message_stop') {
            done = true;
            break;
          }
          if (data.type === 'content_block_start') {
            await sendThinking(thinkingBlocks([data.content_block]));
            await sendText(textContent([data.content_block]));
          }
          if (data.type === 'content_block_delta' && data.delta?.type === 'thinking_delta') await sendThinking(data.delta.thinking);
          if (data.type === 'content_block_delta' && data.delta?.type === 'text_delta') await sendText(data.delta.text);
          if (data.type === 'message_start') Object.assign(usage, usageFields(data.message?.usage));
          if (data.type === 'message_delta') {
            Object.assign(usage, usageFields(data.usage));
            finishReason = data.delta?.stop_reason ?? finishReason;
          }
        } else {
          const choice = data.choices?.[0];
          Object.assign(usage, usageFields(data.usage));
          await sendThinking(thinkingText(choice?.delta));
          await splitter.append(textContent(choice?.delta?.content) || textContent(choice?.delta?.refusal));
          finishReason = choice?.finish_reason ?? finishReason;
        }
      }
      if (!done && !finishReason) throw new RequestError('上游流式响应提前断开。');
    } else {
      const data = parseJson(await readBody(response.body, responseLimit));
      if (data?.error) throw new RequestError(upstreamError(data, '上游接口返回了错误。'));
      toolTurn?.response(data);
      usage = usageFields(data?.usage);
      finishReason = data?.choices?.[0]?.finish_reason ?? data?.stop_reason;
      const text = responseContent(data, request.provider, config.responsePath);
      if (splitter) {
        await sendThinking(thinkingText(data?.choices?.[0]?.message));
        await splitter.append(text);
      } else {
        const thinking = request.provider === 'anthropic' ? thinkingBlocks(data?.content)
          : config.thinkingPath ? atPath(data, config.thinkingPath) : '';
        await sendThinking(thinking);
        await sendText(text);
      }
    }
    await splitter?.flush();
    let tools;
    try { tools = toolTurn?.finish(); } catch (error) { throw new RequestError(error.message); }
    if (tools && ['length', 'max_tokens', 'content_filter'].includes(finishReason)) {
      throw new RequestError('模型在工具调用完成前停止，未应用这批操作。');
    }
    if (tools) await emit('tool_turn', tools);
    else if (!receivedText) throw new RequestError('接口已响应，但没有返回最终答复。');
    if (usage.total === undefined && usage.input !== undefined && usage.output !== undefined) {
      usage.total = usage.input + usage.output;
    }
    await emit('done', { status, duration: Math.round(performance.now() - started), usage, finishReason });
  } catch (error) {
    if (!clientSignal.aborted) {
      let message = error instanceof RequestError ? error.message : '无法连接到上游接口。请检查接口地址和网络。';
      if (controller.signal.reason?.message === 'timeout') message = '请求超时。可在运行设置中调整超时时间。';
      if (token) message = message.replaceAll(token, '••••');
      await emit('error', { status, message: message.slice(0, 1800), duration: Math.round(performance.now() - started) });
    }
  } finally {
    clearTimeout(timeout);
  }
}

function streamRun(request, params) {
  const encoder = new TextEncoder();
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const disconnected = new AbortController();
  const signal = AbortSignal.any([request.signal, disconnected.signal]);
  writer.closed.catch(() => disconnected.abort());

  async function emit(type, data) {
    await writer.write(encoder.encode(JSON.stringify({ type, ...data }) + '\n'));
  }
  const task = run(params, signal, emit);
  const close = () => writer.close().catch(() => {});
  void task.then(close, close);

  return new Response(readable, {
    headers: { ...commonHeaders, 'Content-Type': 'application/x-ndjson; charset=utf-8' },
  });
}

async function handleOffice(request, path) {
  try {
    const { importFile, exportFile, generatedFile } = await import('./office/formats.mjs');
    if (path === '/api/office/import') {
      const name = decodeURIComponent(request.headers.get('x-file-name') || '');
      let upload = await readBuffer(request.body, officeLimit);
      if (/\.(?:docx|pptx|xlsx)$/i.test(name) && upload.subarray(0, 8).toString('hex') === 'd0cf11e0a1b11ae1') {
        const { default: cryptoOffice } = await import('officecrypto-tool');
        if (cryptoOffice.isEncrypted(upload)) {
          const password = decodeURIComponent(request.headers.get('x-office-password') || '');
          if (!password) return Response.json({ code: 'office-password', message: '这份文档需要打开密码。' }, { status: 400, headers: commonHeaders });
          try {
            if (password.length > 255) throw Error();
            upload = await cryptoOffice.decrypt(upload, { password });
          } catch {
            return Response.json({ code: 'office-password', message: '密码不正确，或文件的加密格式无法读取。' }, { status: 400, headers: commonHeaders });
          }
        }
      }
      const file = await importFile(upload, name);
      return Response.json(file, { headers: commonHeaders });
    }
    const params = parseJson(await readBody(request.body, officeLimit));
    if (path === '/api/office/generate') {
      return Response.json(generatedFile(params.type, params.output), { headers: commonHeaders });
    }
    if (!['word', 'sheet', 'slide', 'mind', 'board', 'python'].includes(params?.file?.type) || !params.file.content) {
      throw new RequestError('文档格式无效。');
    }
    if (params.password !== undefined && (typeof params.password !== 'string' || !params.password.length ||
        params.password.length > 255 || !['word', 'slide', 'sheet'].includes(params.file.type))) throw new RequestError('加密密码或文件类型无效。');
    const output = await exportFile(params.file, params.variant);
    let buffer = output.buffer;
    if (params.password) {
      const { default: cryptoOffice } = await import('officecrypto-tool');
      buffer = cryptoOffice.encrypt(buffer, { password: params.password });
    }
    return new Response(buffer, { headers: { ...commonHeaders, 'Content-Type': output.mime } });
  } catch (error) {
    const message = error.message || '文档处理失败。';
    return Response.json({ message: /[\u3400-\u9fff]/.test(message) ? message.slice(0, 240) : '无法处理该文件。请检查格式或另存为受支持的文件类型。' },
      { status: 400, headers: commonHeaders });
  }
}

export async function handleRequest(request, origin, { allowMissingOrigin = false } = {}) {
  const url = new URL(request.url);
  if (url.protocol + '//' + url.host !== origin) return new Response(null, { status: 403 });
  const path = url.pathname;
  if (['/api/team', '/api/run', '/api/models', '/api/office/import', '/api/office/export', '/api/office/generate'].includes(path) && request.method === 'POST') {
    const requestOrigin = request.headers.get('origin');
    const trustedOrigin = requestOrigin === origin || (allowMissingOrigin && requestOrigin === null);
    const contentType = path === '/api/office/import' ? 'application/octet-stream' : 'application/json';
    if (!trustedOrigin || !request.headers.get('content-type')?.startsWith(contentType)) {
      return new Response(null, { status: 403 });
    }
    if (path === '/api/team') {
      try {
        const payload = JSON.parse(await readBody(request.body, 23 * 1024 * 1024));
        return Response.json(await teamRequest(payload, request.headers.get('x-harness-session')), { headers: commonHeaders });
      } catch (e) {
        return Response.json({ message: e.status ? e.message : '无法完成团队请求，请检查网络或稍后重试。' }, { status: e.status || 502, headers: commonHeaders });
      }
    }
    if (path.startsWith('/api/office/')) return handleOffice(request, path);
    let params;
    try {
      params = JSON.parse(await readBody(request.body, requestLimit));
    } catch {
      return Response.json({ message: '请求过大或格式无效。' }, { status: 400, headers: commonHeaders });
    }
    if (path === '/api/models') {
      return Response.json(await discoverModels(params?.config, request.signal), { headers: commonHeaders });
    }
    return streamRun(request, params);
  }

  if (path === '/python-frame.html' && request.method === 'GET') {
    const bridge = await readFile(new URL('./office/python/bridge.js', import.meta.url), 'utf8');
    const hash = createHash('sha256').update(bridge).digest('base64');
    const policy = `sandbox allow-scripts; default-src 'none'; script-src 'sha256-${hash}' blob: 'wasm-unsafe-eval'; worker-src blob:; connect-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`;
    return new Response('<!doctype html><script>' + bridge + '</script>', { headers: {
      ...commonHeaders, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': policy,
    } });
  }
  const chunk = /^\/editor-chunks\/[a-zA-Z0-9_-]+-[A-Z0-9]{8}\.js$/.test(path);
  const asset = chunk ? ['public' + path, 'text/javascript; charset=utf-8'] : assets.get(path);
  if (!asset || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 404 });
  try {
    let content = await readFile(new URL(asset[0], import.meta.url));
    const headers = { ...commonHeaders, 'Content-Type': asset[1] };
    if (chunk) headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    if (path === '/') {
      const nonce = randomBytes(16).toString('base64');
      headers['Content-Security-Policy'] = headers['Content-Security-Policy'].replace("style-src 'self'", "style-src 'self' 'nonce-" + nonce + "'");
      content = content.toString().replace('<head>', '<head><meta name="style-nonce" content="' + nonce + '">');
    }
    return new Response(request.method === 'GET' ? content : null, {
      headers,
    });
  } catch (err) {
    if (err.code === 'ENOENT') return new Response(null, { status: 404 });
    return new Response('无法加载工作台资源。', { status: 500 });
  }
}
