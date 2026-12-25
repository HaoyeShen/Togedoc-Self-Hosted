export const editTool = 'edit_current_document';

const text = { type: 'string' };
const integer = { type: 'integer' };
const color = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' };
const variant = (action, properties, required = Object.keys(properties)) => ({
  type: 'object', properties: { action: { type: 'string', enum: [action] }, ...properties },
  required: ['action', ...required], additionalProperties: false,
});

const slideFields = {
  title: text, body: text, notes: text, color,
  layout: { type: 'string', enum: ['cover', 'content', 'statement'] },
};

const contracts = {
  word: [
    variant('replace_text', { find: text, text, all: { type: 'boolean' } }, ['find', 'text']),
    variant('insert_markdown', { afterBlock: { ...integer, description: '顶层块索引，从 0 开始，-1 为文首' }, markdown: text }),
    variant('replace_document', { markdown: text }),
  ],
  sheet: [
    variant('set_cells', { sheet: text, cells: { type: 'array', minItems: 1, maxItems: 1500, items: {
      type: 'object', properties: { address: text, value: { type: ['string', 'number', 'boolean', 'null'] } },
      required: ['address', 'value'], additionalProperties: false,
    } } }),
    variant('add_sheet', { name: text }),
    variant('rename_sheet', { sheet: text, name: text }),
  ],
  slide: [
    variant('update_slide', { page: integer, ...slideFields }, ['page']),
    variant('insert_slide', { page: integer, ...slideFields }, ['page']),
    variant('delete_slide', { page: integer }),
  ],
  mind: [
    variant('rename_node', { node: text, label: text }),
    variant('add_node', { parent: text, label: text, color }, ['parent', 'label']),
    variant('recolor_node', { node: text, color }),
    variant('delete_branch', { node: text }),
  ],
};

export function getEditTool(type) {
  if (!Object.hasOwn(contracts, type)) return null;
  return {
    name: editTool,
    description: '修改当前打开的文档。仅按用户要求修改，保留其余内容。每批有效修改会立即显示。PPT 页码从 1 开始，思维导图引用快照中的节点 ID。仅在用户明确要求整篇重写时替换整份 Word 文档。',
    parameters: {
      type: 'object', properties: { operations: { type: 'array', minItems: 1, maxItems: 30, items: { anyOf: contracts[type] } } },
      required: ['operations'], additionalProperties: false,
    },
  };
}
