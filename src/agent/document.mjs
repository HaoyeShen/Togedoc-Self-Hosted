import { snapshot, applyOperations } from '../desktop-office/renderer/agent-edits.mjs';
import { readModel, writeModel } from '../desktop-office/renderer/team-model.mjs';
import { getEditTool } from './contract.mjs';

export function capture(doc, type, name) {
  const file = { type, name, content: readModel(doc, type) };
  return { context: snapshot(file), file, schema: getEditTool(type).parameters };
}
export function proposal(captured, operations) {
  const { file } = captured;
  const result = applyOperations(file, operations);
  return {
    changes: result.changes,
    apply(doc) {
      const current = readModel(doc, file.type);
      if (JSON.stringify(current) !== JSON.stringify(file.content)) throw Error('文档已更新，请根据最新内容重新生成。');
      writeModel(doc, file.type, current, result.content, { replaceWord: file.type === 'word' });
    },
  };
}

export function describe(operations) {
  const snippet = value => String(value ?? '').replace(/\s+/g, ' ').slice(0, 85);
  return operations.map(op => {
    switch (op.action) {
      case 'replace_document': return '替换整篇正文 · ' + snippet(op.markdown);
      case 'insert_markdown': return (op.afterBlock < 0 ? '在文首插入' : '在第 ' + (op.afterBlock + 1) + ' 块后插入') + ' · ' + snippet(op.markdown);
      case 'replace_text': return '替换' + (op.all ? '全部' : '一处') + '「' + snippet(op.find) + '」为「' + snippet(op.text) + '」';
      case 'set_cells': return '更新 ' + op.sheet + ' 的 ' + op.cells.length + ' 个单元格 · ' + op.cells.slice(0, 3).map(c => c.address + ' = ' + snippet(c.value)).join('，');
      case 'add_sheet': return '新建工作表 · ' + snippet(op.name);
      case 'rename_sheet': return '重命名工作表 · ' + snippet(op.sheet) + ' → ' + snippet(op.name);
      case 'delete_slide': return '删除第 ' + op.page + ' 页幻灯片';
      case 'insert_slide': return '插入第 ' + op.page + ' 页幻灯片 · ' + snippet(op.title);
      case 'update_slide': return '更新第 ' + op.page + ' 页幻灯片 · ' + snippet(op.title ?? op.body ?? op.notes ?? op.layout ?? op.color);
      case 'add_node': return '添加子主题 · ' + snippet(op.label);
      case 'rename_node': return '重命名主题 · ' + snippet(op.label);
      case 'recolor_node': return '修改主题颜色 · ' + snippet(op.color);
      case 'delete_branch': return '删除分支及其子主题 · ' + snippet(op.node);
    }
  }).join('\n');
}
