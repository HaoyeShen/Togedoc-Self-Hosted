import { getAgentTools } from './contract.mjs';

export function nativeAgent(config, request) {
  if (!request || config.provider === 'custom') return null;
  return { tools: getAgentTools(request.type), turns: Array.isArray(request.turns) ? request.turns.slice(0, 5) : [] };
}

export function attachAgent(body, provider, agent) {
  body.tools = agent.tools.map(tool => provider === 'openai' ? { type: 'function', function: tool }
    : { name: tool.name, description: tool.description, input_schema: tool.parameters });

  const messages = [...body.messages];
  for (const turn of agent.turns) {
    if (!turn?.assistant || !Array.isArray(turn.results) || !turn.results.length) continue;
    messages.push(turn.assistant);
    if (provider === 'openai') {
      for (const result of turn.results) messages.push({ role: 'tool', tool_call_id: result.id, content: result.content });
    } else {
      messages.push({ role: 'user', content: turn.results.map(result => ({
        type: 'tool_result', tool_use_id: result.id, content: result.content, ...(result.error ? { is_error: true } : {}),
      })) });
    }
  }
  body.messages = messages;
}

export function collectAgentTurn(provider) {
  const items = new Map();
  let content = '';
  let reasoning = '';
  let reasoningDetails = [];
  if (provider === 'anthropic') {
    return {
      event(data) {
        if (data.type === 'content_block_start') {
          items.set(data.index, { block: { ...data.content_block }, inputJSON: '' });
        } else if (data.type === 'content_block_delta') {
          const item = items.get(data.index);
          if (!item) return;
          const delta = data.delta;
          if (delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string' && item.block.type === 'tool_use') {
            item.inputJSON += delta.partial_json;
            return [{ key: data.index, id: item.block.id, name: item.block.name, text: delta.partial_json }];
          }
          if (delta?.type === 'text_delta') item.block.text = (item.block.text || '') + (delta.text || '');
          if (delta?.type === 'thinking_delta') item.block.thinking = (item.block.thinking || '') + (delta.thinking || '');
          if (delta?.type === 'signature_delta') item.block.signature = (item.block.signature || '') + (delta.signature || '');
        }
      },
      response(data) {
        if (Array.isArray(data?.content)) data.content.forEach((block, index) => items.set(index, { block, inputJSON: '' }));
      },
      finish() {
        const blocks = [];
        const calls = [];
        for (const [key, { block, inputJSON }] of [...items].sort((a, b) => a[0] - b[0])) {
          if (block.type === 'tool_use') {
            const args = inputJSON || JSON.stringify(block.input ?? {});
            let input;
            try { input = JSON.parse(args); } catch { input = {}; }
            blocks.push({ ...block, input });
            calls.push({ key, id: block.id, name: block.name, args });
          } else {
            blocks.push(block);
          }
        }
        return assemble({ role: 'assistant', content: blocks }, calls);
      },
    };
  }
  function append(delta) {
    if (!delta) return;
    if (typeof delta.content === 'string') content += delta.content;
    if (typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content;
    if (Array.isArray(delta.reasoning_details)) reasoningDetails.push(...delta.reasoning_details);
    if (!Array.isArray(delta.tool_calls)) return;
    const events = [];
    delta.tool_calls.forEach((part, offset) => {
      const index = part.index ?? offset;
      const call = items.get(index) || { key: index, id: '', name: '', args: '' };
      if (part.id) call.id = part.id;
      if (part.function?.name && part.function.name !== call.name) call.name += part.function.name;
      if (typeof part.function?.arguments === 'string') {
        call.args += part.function.arguments;
        events.push({ key: index, id: call.id, name: call.name, text: part.function.arguments });
      }
      items.set(index, call);
    });
    return events;
  }
  return {
    event: data => append(data?.choices?.[0]?.delta),
    response: data => append(data?.choices?.[0]?.message),
    finish() {
      const calls = [...items].sort((a, b) => a[0] - b[0]).map(([, call]) => call);
      return assemble({
        role: 'assistant', content: content || null,
        tool_calls: calls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.args } })),
        ...(reasoning ? { reasoning_content: reasoning } : {}),
        ...(reasoningDetails.length ? { reasoning_details: reasoningDetails } : {}),
      }, calls);
    },
  };
}

function assemble(assistant, calls) {
  if (!calls.length) return null;
  if (calls.length > 10 || calls.some(call => typeof call.id !== 'string' || !call.id)) {
    throw new Error('上游返回了无效的文档工具调用。');
  }
  return { assistant, calls };
}
