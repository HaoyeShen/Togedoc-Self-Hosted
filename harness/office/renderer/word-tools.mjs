import { ySyncPluginKey } from '@tiptap/y-tiptap';
import { Plugin } from '@tiptap/pm/state';
import { DOMSerializer } from '@tiptap/pm/model';
import { ReplaceStep } from '@tiptap/pm/transform';
import { catalogNames, wordCatalog, wordText } from '../word-references.mjs';
import { validColor } from '../model.mjs';
import { agentTool, compareFile, conversionTools, readAloud } from './office-review.mjs';
import { action, editDialog, el, field, iconAction, iconSelect, selectField, toolGroup } from './ui.mjs';
import { drawInk } from './office-capture.mjs';
import { originalWordNode, paragraphFormatKeys, runFormatMarks, wordParagraphFormat, wordRunFormats } from '../word-revisions.mjs';
import { wordPaperSizes, wordSections, wordThemes } from '../word-pages.mjs';

export function wordTracking(active) {
  return new Plugin({
    appendTransaction(transactions, old, state) {
      if (!active() || transactions.length !== 1) return;
      const source = transactions[0];
      if (!source.docChanged || source.getMeta(ySyncPluginKey) || ['wordReview', 'history$', 'preventUpdate'].some(key => source.getMeta(key))) return;
      const { trackedInsertion, trackedDeletion, trackedFormat } = state.schema.marks;
      const result = state.tr;
      const attrs = { id: crypto.randomUUID(), created: Date.now() };
      if (old.doc.textContent === state.doc.textContent) {
        trackFormatting(old.doc, state.doc, result, trackedFormat, attrs);
        if (result.docChanged) return result.setMeta('wordReview', true);
      }
      for (let i = source.steps.length - 1; i >= 0; i--) {
        const step = source.steps[i];
        if (!(step instanceof ReplaceStep) || step.slice.openStart || step.slice.openEnd) continue;
        const previous = source.docs[i], start = previous.resolve(step.from), end = previous.resolve(step.to);
        if (!start.sameParent(end) || !start.parent.isTextblock || start.parent.type.name === 'codeBlock') continue;
        if (step.slice.content.content.some(child => !child.isText)) continue;
        const removed = previous.slice(step.from, step.to).content.content;
        if (removed.some(child => !child.isText)) continue;
        const tail = source.mapping.slice(i + 1);
        const last = result.mapping.map(tail.map(step.from + step.slice.size, -1), -1);
        const first = result.mapping.map(tail.map(step.from, 1), 1);
        if (first < last) {
          result.removeMark(first, last, trackedDeletion);
          result.addMark(first, last, trackedInsertion.create(attrs));
        }
        const deletion = removed.flatMap(child => {
          if (trackedInsertion.isInSet(child.marks)) return [];
          return [trackedDeletion.isInSet(child.marks) ? child : child.mark(trackedDeletion.create(attrs).addToSet(child.marks))];
        });
        if (deletion.length) result.insert(first, deletion);
      }
      if (result.docChanged) return result.setMeta('wordReview', true);
    },
  });
}

function trackFormatting(before, after, tr, mark, change) {
  const ranges = doc => {
    const runs = [], paragraphs = [];
    doc.descendants((node, pos) => {
      if (node.isText) runs.push({ node, from: pos, to: pos + node.nodeSize });
      if (['paragraph', 'heading'].includes(node.type.name)) paragraphs.push({ node, pos });
    });
    return { runs, paragraphs };
  };
  const old = ranges(before), current = ranges(after);
  if (before.content.size === after.content.size) {
    let pointer = 0;
    for (const next of current.runs) {
      while (pointer < old.runs.length && old.runs[pointer].to <= next.from) pointer++;
      for (let i = pointer; i < old.runs.length && old.runs[i].from < next.to; i++) {
        const previous = old.runs[i];
        const from = Math.max(previous.from, next.from), to = Math.min(previous.to, next.to);
        if (from >= to || previous.node.text.slice(from - previous.from, to - previous.from) !== next.node.text.slice(from - next.from, to - next.from)) continue;
        const marks = wordRunFormats(previous.node.marks);
        if (JSON.stringify(marks) === JSON.stringify(wordRunFormats(next.node.marks))) continue;
        const pending = mark.isInSet(previous.node.marks);
        if (pending && JSON.stringify(pending.attrs.before) === JSON.stringify(wordRunFormats(next.node.marks))) tr.removeMark(from, to, mark);
        else tr.addMark(from, to, pending ?? mark.create({ ...change, before: marks }));
      }
    }
  }
  if (old.paragraphs.length !== current.paragraphs.length) return;
  for (const [i, item] of current.paragraphs.entries()) {
    const previous = old.paragraphs[i].node, next = item.node;
    if (previous.textContent !== next.textContent) continue;
    const before = wordParagraphFormat(previous), after = wordParagraphFormat(next);
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    const pending = previous.attrs.paragraphRevision;
    tr.setNodeMarkup(item.pos, undefined, { ...next.attrs, paragraphRevision:
      pending && JSON.stringify(pending.before) === JSON.stringify(after) ? null : pending ?? { ...change, before } });
  }
}

function numberInput(label, value, min, max) {
  const input = field('input', label, String(value));
  Object.assign(input, { type: 'number', min: String(min), max: String(max), required: true });
  return input;
}

export function wordLayoutTools(host, editor, settings, applySettings, insertBlock, toast) {
  const decorations = iconAction('page-border', '页面边框、背景与水印', () => {
    const old = settings();
    const border = field('input', '页面边框颜色'); border.type = 'color'; border.value = validColor(old.border, '#a6b5c8');
    const background = field('input', '页面背景颜色'); background.type = 'color'; background.value = validColor(old.background, '#ffffff');
    const frame = field('input', '显示页面边框'); frame.type = 'checkbox'; frame.checked = Boolean(old.border);
    const colored = field('input', '使用页面背景色'); colored.type = 'checkbox'; colored.checked = Boolean(old.background);
    border.addEventListener('input', () => { frame.checked = true; });
    background.addEventListener('input', () => { colored.checked = true; });
    const mark = field('input', '水印文字', old.watermark); mark.maxLength = 80;
    editDialog(host, '页面边框、背景与水印', [['边框', frame], ['边框颜色', border], ['背景色', colored], ['颜色', background],
      ['水印文字（留空移除）', mark]], () => applySettings({ border: frame.checked ? border.value : '', background: colored.checked ? background.value : '', watermark: mark.value.trim() }));
  });
  const direction = iconSelect('text-direction', '页面文字方向', [['horizontal', '横排'], ['vertical', '竖排']], 'horizontal');
  direction.input.addEventListener('change', () => applySettings({ vertical: direction.input.value === 'vertical' }));
  const grid = iconAction('manuscript', '稿纸网格', () => applySettings({ manuscript: !settings().manuscript }));
  const line = iconAction('line-numbers', '连续行号', () => applySettings({ lineNumbers: !settings().lineNumbers }));
  const cover = iconAction('cover', '插入封面', () => {
    const title = field('input', '封面标题', '文档标题');
    const sub = field('input', '封面副标题');
    title.maxLength = 120;
    sub.maxLength = 180;
    editDialog(host, '插入封面', [['标题', title], ['副标题', sub]], () => {
      if (!title.value.trim()) return '请输入封面标题。';
      editor.chain().focus().insertContentAt(0, { type: 'wordBlock', attrs: { kind: 'cover', title: title.value.trim(), subtitle: sub.value.trim() } }).run();
    }, '插入');
  });
  const section = iconAction('section-break', '插入分节符', () => {
    const type = selectField('分节方式', [['nextPage', '下一页'], ['continuous', '连续'], ['oddPage', '奇数页'], ['evenPage', '偶数页']], 'nextPage');
    editDialog(host, '插入分节符', [['方式', type]], () => insertBlock({ type: 'wordBlock', attrs: { kind: 'section', mode: type.value } }), '插入');
  });
  const deleteSection = iconAction('remove-section', '删除最近的分节符', () => {
    const point = editor.state.selection.from;
    const edges = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'wordBlock' && node.attrs.kind === 'section') edges.push(pos);
    });
    const position = edges.find(pos => pos === point) ?? edges.findLast(pos => pos < point);
    if (position === undefined) return toast('光标前没有分节符。');
    editor.view.dispatch(editor.state.tr.delete(position, position + 1));
  });
  return { refresh() {
    const current = settings();
    direction.input.value = current.vertical ? 'vertical' : 'horizontal';
    grid.setAttribute('aria-pressed', String(current.manuscript));
    line.setAttribute('aria-pressed', String(current.lineNumbers));
  }, groups: [toolGroup(direction.control, decorations, grid, line), toolGroup(cover, iconAction('sheet-plus', '插入空白页', () => {
    insertBlock([{ type: 'pageBreak' }, { type: 'paragraph' }, { type: 'pageBreak' }]);
  }), section, deleteSection)] };
}

export function wordReferenceTools(host, editor, insertBlock, editFootnote, toast, context, editNoteSeparators) {
  let depth = 3;
  const type = iconSelect('toc', '插入目录或索引', [['', '选择目录'], ...['toc', 'figures', 'tables', 'index'].map(kind => [kind, catalogNames[kind]])], '');
  type.input.addEventListener('change', () => {
    if (type.input.value) insertBlock({ type: 'wordBlock', attrs: { kind: type.input.value, level: depth } });
    type.input.value = '';
  });
  const levels = iconSelect('heading-levels', '目录显示级别', [[1, '一级标题'], [2, '两级标题'], [3, '三级标题']], '3');
  levels.input.addEventListener('change', () => {
    depth = Number(levels.input.value);
    const tr = editor.state.tr;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'wordBlock' && node.attrs.kind === 'toc') tr.setNodeMarkup(pos, undefined, { ...node.attrs, level: depth });
    });
    if (tr.docChanged) editor.view.dispatch(tr);
  });
  function navigate(kind, step) {
    const point = editor.state.selection.from;
    const positions = [];
    editor.state.doc.descendants((node, position) => { if (node.type.name === kind) positions.push(position); });
    const next = step > 0 ? positions.find(position => position > point) ?? positions[0] : positions.findLast(position => position < point) ?? positions.at(-1);
    if (next === undefined) return toast('文档里没有' + (kind === 'footnote' ? '脚注' : '尾注') + '。');
    editor.chain().focus().setNodeSelection(next).scrollIntoView().run();
  }
  function caption() {
    const kind = selectField('题注类型', [['figure', '图'], ['table', '表']], 'figure');
    const value = field('input', '题注说明'); value.maxLength = 150;
    editDialog(host, '插入题注', [['类型', kind], ['题注说明', value]], () => {
      if (!value.value.trim()) return '请输入题注说明。';
      const count = wordCatalog(editor.getJSON(), kind.value === 'figure' ? 'figures' : 'tables').length;
      insertBlock({ type: 'paragraph', attrs: { caption: { kind: kind.value, label: value.value.trim() },
        bookmark: 'h_' + crypto.randomUUID().replaceAll('-', '') },
      content: [{ type: 'text', text: (kind.value === 'figure' ? '图 ' : '表 ') + (count + 1) + ' ' + value.value.trim() }] });
    }, '插入');
  }
  function crossReference() {
    const entries = [];
    editor.state.doc.descendants((node, pos) => {
      if ((node.type.name === 'heading' || node.attrs.caption) && node.textContent) entries.push({ node, pos });
    });
    if (!entries.length) return toast('请先创建标题或题注。');
    const choice = selectField('引用目标', entries.map(({ node }, i) => [String(i), node.textContent]), '0');
    editDialog(host, '插入交叉引用', [['目标', choice]], () => {
      const { node, pos } = entries[Number(choice.value)];
      const anchor = node.attrs.bookmark || 'h_' + crypto.randomUUID().replaceAll('-', '');
      const { selection } = editor.state;
      const tr = editor.state.tr;
      if (!node.attrs.bookmark) tr.setNodeMarkup(pos, undefined, { ...node.attrs, bookmark: anchor });
      if (!selection.$to.parent.isTextblock) return '请先把光标放在正文中。';
      tr.insert(selection.to, editor.schema.nodes.wordReference.create({ anchor, label: node.textContent.slice(0, 130) }));
      editor.view.dispatch(tr);
    }, '插入');
  }
  function markIndex() {
    const { from, to } = editor.state.selection;
    if (from === to) return toast('请先选中一个索引词。');
    const word = field('input', '索引项', editor.state.doc.textBetween(from, to, ' ').slice(0, 100));
    word.maxLength = 100;
    editDialog(host, '标记索引项', [['索引词', word]], () => {
      if (!word.value.trim()) return '请输入索引词。';
      editor.view.dispatch(editor.state.tr.addMark(from, to, editor.schema.marks.wordIndex.create({ text: word.value.trim(), id: crypto.randomUUID() })));
    });
  }
  function refresh() {
    if (!host.isConnected) return;
    for (const block of editor.view.dom.querySelectorAll('[data-word-block]')) {
      const { wordBlock: kind, wordTitle: title, wordSubtitle: subtitle, wordLevel: level, wordMode: mode } = block.dataset;
      const values = wordCatalog(editor.getJSON(), kind, level);
      block.replaceChildren(el('strong', '', title || catalogNames[kind] || '参考'));
      if (kind === 'cover') block.append(el('p', '', subtitle));
      else if (kind === 'section') block.append(el('span', 'office-muted', ({ nextPage: '下一页', continuous: '连续', oddPage: '奇数页', evenPage: '偶数页' })[mode] ?? '下一页'));
      else {
        const list = el('ol', 'word-reference-list');
        for (const entry of values.slice(0, 200)) {
          const item = el('li', '', entry.title);
          item.style.setProperty('--word-depth', entry.level - 1);
          list.append(item);
        }
        if (!values.length) list.append(el('li', 'office-muted', '暂无可收录内容'));
        block.append(list);
      }
    }
  }
  function jump(anchor) {
    editor.state.doc.descendants((node, pos) => {
      if (node.attrs.bookmark === anchor) editor.chain().focus().setTextSelection(pos + 1).scrollIntoView().run();
    });
  }
  editor.view.dom.addEventListener('click', event => {
    const anchor = event.target.closest?.('[data-word-reference]')?.dataset.wordReference;
    if (anchor) jump(anchor);
  });
  return { refresh, groups: [
    toolGroup(type.control, levels.control, iconAction('refresh', '更新目录与索引', () => { refresh(); toast('已更新目录与索引。'); }),
      agentTool('auto-outline', 'Agent 生成目录结构', '请为这份文档提出清晰的目录结构，建议各节标题和层级。', context)),
    toolGroup(iconAction('footnote', '编辑脚注', () => editFootnote(undefined, 'footnote')), iconAction('footnote-prev', '上一条脚注', () => navigate('footnote', -1)),
      iconAction('footnote-next', '下一条脚注', () => navigate('footnote', 1)), iconAction('endnote', '插入或编辑尾注', () => editFootnote(undefined, 'endnote')),
      iconAction('endnote-prev', '上一条尾注', () => navigate('endnote', -1)), iconAction('endnote-next', '下一条尾注', () => navigate('endnote', 1)),
      iconAction('note-separator', '脚注与尾注分隔线', editNoteSeparators)),
    toolGroup(iconAction('caption', '插入题注', caption), iconAction('cross-reference', '插入交叉引用', crossReference), iconAction('flag', '标记索引项', markIndex)),
    ...(context?.makeCopy ? [toolGroup(iconAction('mail-merge', '使用数据批量生成邮件', () => mailMerge(host, editor, context, toast)))] : []),
  ] };
}

function mailMerge(host, editor, context, toast) {
  const input = field('textarea', '邮件合并数据');
  input.maxLength = 24000;
  input.placeholder = '姓名,部门\n小李,设计部\n小王,运营部';
  const picker = field('input', '选择 CSV 或 TSV 数据');
  picker.type = 'file';
  picker.accept = '.csv,.tsv,.txt';
  picker.addEventListener('change', async () => {
    try {
      if (picker.files[0]?.size > 96_000) return toast('请选择 96 KB 以下的 CSV 或 TSV。');
      if (picker.files[0]) input.value = (await picker.files[0].text()).slice(0, 24000);
    } catch { toast('无法读取合并数据。'); }
  });
  const { status } = editDialog(host, '邮件合并', [['载入数据表', picker], ['行数据（首行为字段名）', input]], () => {
    const rows = delimitedRows(input.value);
    if (!rows || rows.length < 2 || rows.length > 101 || !rows[0].length || rows[0].length > 40) return '请输入标题行和 1–100 条数据。';
    const [columns, ...values] = rows;
    if (new Set(columns).size !== columns.length || columns.some(name => !name) || values.some(row => row.length !== columns.length)) {
      return '字段名必须唯一且非空，每行的列数需和标题行一致。';
    }
    const content = editor.getJSON();
    const names = new Set(columns);
    const tokens = /\{\{\s*([^{}]+?)\s*\}\}/g;
    const placeholders = new Set();
    const scan = node => {
      if (node.type === 'text') for (const token of node.text.matchAll(tokens)) placeholders.add(token[1]);
      for (const child of node.content ?? []) scan(child);
    };
    scan(content);
    if (!placeholders.size || [...placeholders].some(name => !names.has(name))) return '在正文输入 {{字段名}}，并确保数据中有同名字段。';
    const blocks = values.flatMap((row, index) => {
      const map = new Map(columns.map((name, i) => [name, row[i]]));
      function copy(node) {
        if (node.type === 'text') return { ...node, marks: node.marks?.filter(mark => !['wordComment', 'trackedDeletion', 'trackedInsertion'].includes(mark.type)),
          text: node.marks?.some(mark => mark.type === 'trackedDeletion') ? '' : node.text.replace(tokens, (_, name) => map.get(name) ?? '') };
        if (!node.content) return structuredClone(node);
        return { ...node, content: node.content.map(copy).filter(child => child.type !== 'text' || child.text) };
      }
      return [...(index ? [{ type: 'pageBreak' }] : []), ...content.content.map(copy)];
    });
    const result = { type: 'doc', content: blocks, ...(context.pageSettings?.() ? { pageSettings: context.pageSettings() } : {}) };
    if (JSON.stringify(result).length > 8_000_000) return '合并后的文件过大，请减少记录或图片。';
    void context.makeCopy(result, '邮件合并 · ' + context.fileName()).catch(error => toast(error.message));
  }, '生成合并文档');
  status.textContent = '在正文中写入 {{字段名}}，每行数据生成一份内容，合并结果另存为新文档。';
}

function delimitedRows(source) {
  const input = source.trim().replace(/^\uFEFF/, '');
  if (!input) return [];
  const separator = input.split('\n', 1)[0].includes('\t') ? '\t' : ',';
  const rows = [];
  let row = [], field = '', quoted = false;
  const push = () => { row.push(field.trim()); field = ''; };
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (char === '"') {
      if (quoted && input[i + 1] === '"') { field += '"'; i++; }
      else if (quoted || !field) quoted = !quoted;
      else field += char;
    } else if (quoted) field += char;
    else if (char === separator) push();
    else if (char === '\n') { push(); rows.push(row); row = []; }
    else if (char !== '\r') field += char;
  }
  if (quoted) return null;
  push();
  rows.push(row);
  return rows;
}

export function wordReviewTools(host, editor, wrap, getContent, setReview, toast, context) {
  const review = () => getContent().review ?? {};
  const tracking = iconAction('track-changes', '开启或停止文字修订', () => setReview({ tracking: !review().tracking }));
  const lock = iconAction('lock', '限制编辑或解除定稿', () => {
    if (review().locked) setReview({ locked: false });
    else editDialog(host, '文档定稿', [], () => setReview({ locked: true, tracking: false }), '设为只读').status.textContent = '应用内将限制正文和 Agent 编辑。可从审阅页解除定稿。';
  });
  const view = iconSelect('review-mode', '修订显示方式', [['markup', '显示标记'], ['final', '最终状态'], ['original', '原始状态']], 'markup');
  const original = el('div', 'tiptap word-original-preview');
  original.hidden = true;
  original.setAttribute('aria-label', '修订前正文');
  editor.view.dom.after(original);
  function refreshOriginal() {
    const show = view.input.value === 'original';
    original.hidden = !show;
    editor.view.dom.hidden = show;
    if (show) {
      const doc = editor.schema.nodeFromJSON(originalWordNode(editor.getJSON()));
      original.replaceChildren(DOMSerializer.fromSchema(editor.schema).serializeFragment(doc.content));
    }
  }
  view.input.addEventListener('change', () => {
    wrap.dataset.review = view.input.value;
    refreshOriginal();
  });
  editor.on('update', refreshOriginal);
  const spell = iconAction('spell-check', '切换拼写检查', () => {
    editor.view.dom.spellcheck = !editor.view.dom.spellcheck;
    spell.setAttribute('aria-pressed', String(editor.view.dom.spellcheck));
  });
  function records(kind) {
    const output = [];
    editor.state.doc.descendants((node, pos) => {
      for (const mark of node.marks ?? []) {
        if (!kind.includes(mark.type.name)) continue;
        output.push({ id: mark.attrs.id, mark, from: pos, to: pos + node.nodeSize, text: node.text ?? '' });
      }
      if (kind.includes('paragraphRevision') && node.attrs.paragraphRevision) output.push({
        ...node.attrs.paragraphRevision, node, attribute: 'paragraphRevision', from: pos, to: pos + node.nodeSize, text: node.textContent });
      if (kind.includes('sectionRevision') && node.attrs.sectionRevision) output.push({
        ...node.attrs.sectionRevision, node, attribute: 'sectionRevision', from: pos, to: pos + node.nodeSize, text: '分节设置' });
    });
    if (kind.includes('sectionRevision') && getContent().pageSettingsRevision) output.unshift({
      ...getContent().pageSettingsRevision, attribute: 'pageSettingsRevision', from: 0, to: 1, text: '首页节设置' });
    return output;
  }
  const kinds = ['trackedInsertion', 'trackedDeletion', 'trackedFormat', 'paragraphRevision', 'sectionRevision'];
  function resolveChange(accept, all = false) {
    const items = records(kinds);
    if (!items.length) return toast('当前没有待处理的修订。');
    const point = editor.state.selection.from;
    const current = items.find(item => item.from <= point && item.to > point) ?? items.find(item => item.from >= point) ?? items[0];
    const tr = editor.state.tr.setMeta('wordReview', true);
    const chosen = items.filter(item => all || item.id === current.id);
    for (const item of chosen.filter(item => item.attribute)) {
      if (item.attribute === 'pageSettingsRevision') {
        if (!accept) getContent().pageSettings = item.before;
        delete getContent().pageSettingsRevision;
        continue;
      }
      const attrs = { ...item.node.attrs, [item.attribute]: null };
      let type = item.node.type;
      if (!accept && item.attribute === 'sectionRevision') attrs.settings = item.before;
      if (!accept && item.attribute === 'paragraphRevision') {
        type = editor.schema.nodes[item.before.type] ?? type;
        for (const key of paragraphFormatKeys) delete attrs[key];
        Object.assign(attrs, item.before.attrs);
      }
      tr.setNodeMarkup(item.from, type, attrs);
    }
    for (const item of chosen.filter(item => item.mark?.type.name === 'trackedFormat')) {
      tr.removeMark(item.from, item.to, item.mark);
      if (!accept) {
        for (const name of runFormatMarks) tr.removeMark(item.from, item.to, editor.schema.marks[name]);
        for (const original of item.mark.attrs.before ?? []) {
          if (runFormatMarks.includes(original.type)) tr.addMark(item.from, item.to, editor.schema.mark(original.type, original.attrs));
        }
      }
    }
    for (const item of chosen.filter(item => ['trackedInsertion', 'trackedDeletion'].includes(item.mark?.type.name)).reverse()) {
      const drop = accept ? item.mark.type.name === 'trackedDeletion' : item.mark.type.name === 'trackedInsertion';
      if (drop) tr.delete(item.from, item.to);
      else tr.removeMark(item.from, item.to, item.mark);
    }
    if (tr.docChanged) editor.view.dispatch(tr);
    else setReview({});
  }
  function navigate(delta, marks) {
    const items = records(marks);
    const point = editor.state.selection.from;
    const next = delta > 0 ? items.find(item => item.from > point) ?? items[0] : items.findLast(item => item.from < point) ?? items.at(-1);
    if (!next) return toast('文档中没有这类标记。');
    if (next.attribute) editor.chain().focus().setTextSelection(Math.max(1, next.from + (next.node?.isTextblock ? 1 : 0))).scrollIntoView().run();
    else editor.chain().focus().setTextSelection({ from: next.from, to: next.to }).scrollIntoView().run();
  }
  function reviewPane() {
    const dialog = el('dialog', 'office-edit-dialog word-review-dialog');
    dialog.setAttribute('aria-label', 'Word 审阅窗格');
    const list = el('div', 'office-versions');
    const labels = { trackedInsertion: '插入', trackedDeletion: '删除', trackedFormat: '字符格式',
      paragraphRevision: '段落格式', sectionRevision: '分节设置', pageSettingsRevision: '首页节设置', wordComment: '批注' };
    const entries = new Map();
    for (const record of records([...kinds, 'wordComment'])) if (!entries.has(record.id)) entries.set(record.id, record);
    for (const record of entries.values()) {
      const kind = record.mark?.type.name ?? record.attribute;
      const info = el('div', 'word-review-info');
      info.append(el('strong', '', labels[kind]), el('p', 'office-muted', (record.mark?.attrs.text || record.text || labels[kind]).slice(0, 150)));
      const jump = iconAction('right', '定位这处' + labels[kind], () => {
        dialog.close();
        const position = record.node ? record.from + 1 : record.from;
        editor.chain().focus().setTextSelection(Math.max(1, Math.min(position, editor.state.doc.content.size - 1))).scrollIntoView().run();
      });
      const row = el('div', 'office-version-row');
      row.append(info, jump);
      list.append(row);
    }
    if (!list.children.length) list.append(el('p', 'office-muted', '没有待处理的修订或批注。'));
    dialog.append(el('h3', '', '审阅窗格'), list, action('关闭', () => dialog.close()));
    host.append(dialog);
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.showModal();
  }
  function markup() {
    const fields = [['comments', '批注'], ['content', '文字插入与删除'], ['format', '格式变化']].map(([key, label]) => {
      const input = field('input', label);
      input.type = 'checkbox';
      input.checked = !wrap.classList.contains('word-hide-' + key);
      return [key, label, input];
    });
    editDialog(host, '显示修订标记', fields.map(([, label, input]) => [label, input]), () => {
      for (const [key, , input] of fields) wrap.classList.toggle('word-hide-' + key, !input.checked);
    });
  }
  function comments() {
    const note = field('textarea', '批注文字');
    note.maxLength = 1200;
    const { from, to } = editor.state.selection;
    const { form, status } = editDialog(host, 'Word 批注', [['新批注（先选中正文）', note]], () => {
      if (review().locked) return '请先解除定稿。';
      if (from === to) return '请先选中要批注的正文。';
      if (!note.value.trim()) return '请输入批注内容。';
      const mark = editor.schema.marks.wordComment.create({ id: crypto.randomUUID(), text: note.value.trim(), created: Date.now() });
      editor.view.dispatch(editor.state.tr.addMark(from, to, mark));
    }, '插入批注');
    const list = el('div', 'office-versions');
    function render() {
      const unique = new Map(records(['wordComment']).map(item => [item.id, item]));
      list.replaceChildren(...Array.from(unique.values(), item => {
        const row = el('div', 'office-version-row');
        row.append(el('div', 'slide-comment-text', item.mark.attrs.text), iconAction('remove', '删除此批注', () => {
          if (review().locked) return;
          const tr = editor.state.tr;
          for (const match of records(['wordComment']).filter(record => record.id === item.id)) tr.removeMark(match.from, match.to, match.mark);
          editor.view.dispatch(tr);
          render();
        }));
        return row;
      }));
    }
    render();
    form.insertBefore(list, status);
  }
  function statistics() {
    const selection = editor.state.selection;
    const text = selection.empty ? (getContent().content ?? []).map(wordText).join('\n') :
      editor.state.doc.textBetween(selection.from, selection.to, '\n');
    const han = text.match(/\p{Script=Han}/gu)?.length ?? 0;
    const words = text.replace(/\p{Script=Han}/gu, ' ').match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
    const dialog = editDialog(host, '字数统计', [], () => {}, '关闭');
    dialog.status.textContent = (selection.empty ? '全文' : '选区') + ' · 中文字符 ' + han + ' · 其他词 ' + words +
      ' · 字符数（不计空白） ' + [...text.replace(/\s/gu, '')].length;
  }
  function resolveAll() {
    const choice = selectField('批处理修订', [['accept', '接受全部修订'], ['reject', '拒绝全部修订']], 'accept');
    editDialog(host, '批处理修订', [['操作', choice]], () => resolveChange(choice.value === 'accept', true));
  }
  const editControls = [tracking, iconAction('accept', '接受当前修订', () => resolveChange(true)),
    iconAction('reject', '拒绝当前修订', () => resolveChange(false)), iconAction('resolve-all', '接受或拒绝全部修订', resolveAll)];
  const summarize = content => (content.content ?? []).map(wordText).filter(Boolean);
  function convert(converter) {
    if (review().locked) return toast('请先解除定稿。');
    const sel = editor.state.selection;
    const from = sel.empty ? 0 : sel.from, to = sel.empty ? editor.state.doc.content.size : sel.to;
    const ranges = [];
    editor.state.doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isText || node.marks.some(mark => mark.type.name === 'trackedDeletion')) return;
      const start = Math.max(pos, from), end = Math.min(pos + node.nodeSize, to);
      const text = node.text.slice(start - pos, end - pos), output = converter(text);
      if (output !== text) ranges.push({ from: start, to: end, output, marks: node.marks });
    });
    const tr = editor.state.tr;
    for (const item of ranges.reverse()) tr.replaceWith(item.from, item.to, editor.schema.text(item.output, item.marks));
    if (tr.docChanged) editor.view.dispatch(tr);
  }
  return {
    refresh() {
      refreshOriginal();
      tracking.setAttribute('aria-pressed', String(Boolean(review().tracking)));
      lock.setAttribute('aria-pressed', String(Boolean(review().locked)));
      for (const control of editControls) control.disabled = Boolean(review().locked);
      if (editor.isEditable === Boolean(review().locked)) editor.setEditable(!review().locked, false);
    },
    groups: [
      toolGroup(...editControls, view.control, iconAction('change-prev', '上一处修订', () => navigate(-1, kinds)), iconAction('change-next', '下一处修订', () => navigate(1, kinds)), lock),
      toolGroup(iconAction('comment', '插入、查看或删除 Word 批注', comments),
        iconAction('markup', '显示修订标记', markup), iconAction('review-panel', '打开 Word 审阅窗格', reviewPane),
        iconAction('comment-prev', '上一条批注', () => navigate(-1, ['wordComment'])), iconAction('comment-next', '下一条批注', () => navigate(1, ['wordComment'])),
        iconAction('word-count', '字数统计', statistics), spell),
      toolGroup(...compareFile(host, context, 'Word 文档比较', () => summarize(getContent()), summarize, '.docx,.txt,.md', toast),
        iconAction('read-aloud', '朗读 Word 正文', () => readAloud(summarize(getContent()).join('。'), toast)),
        agentTool('proofread', 'Agent 校对', '请校对这份文档，标出错别字、语病和格式问题。', context),
        agentTool('polish', 'Agent 全文润色', '请保持原意，润色当前文档，并将改动应用到文档。', context),
        agentTool('translate', 'Agent 翻译', '请先确认目标语言，再翻译当前文档。', context)),
      toolGroup(...conversionTools(convert), iconAction('pen', 'Word 画笔', () => {
        if (review().locked) return toast('请先解除定稿。');
        drawInk(host, src => editor.chain().focus().setImage({ src, alt: '笔迹' }).run());
      }), ...(context?.encrypt ? [iconAction('file-lock', '导出加密 Word 文档', () => context.encrypt())] : [])),
    ],
  };
}

export function wordViews(host, wrap, paper, editor, outlineButton, context, getContent) {
  const change = iconSelect('view-mode', 'Word 视图模式', [['page', '页面'], ['web', 'Web 版式'], ['writing', '写作模式'], ['outline', '大纲']], 'page');
  change.input.addEventListener('change', () => {
    wrap.dataset.view = change.input.value;
    const outline = outlineButton.getAttribute('aria-pressed') === 'true';
    if ((change.input.value === 'outline') !== outline) outlineButton.click();
  });
  const zoom = iconSelect('zoom', 'Word 显示比例', [['0.65', '65%'], ['0.85', '85%'], ['1', '100%'], ['1.25', '125%'], ['1.5', '150%'], ['2', '200%']], '1');
  zoom.input.addEventListener('change', () => { paper.style.zoom = zoom.input.value; });
  const secondary = el('div', 'word-scroll word-split');
  secondary.setAttribute('aria-label', '拆分窗口的阅读区');
  secondary.hidden = true;
  wrap.after(secondary);
  const copy = el('div', 'word-paper');
  const body = el('div', 'tiptap');
  body.setAttribute('aria-label', 'Word 正文预览');
  copy.append(body);
  secondary.append(copy);
  let sync = false;
  function renderSplit() {
    if (secondary.hidden) return;
    const scroll = secondary.scrollTop;
    body.replaceChildren(...[...editor.view.dom.childNodes].map(node => node.cloneNode(true)));
    secondary.scrollTop = scroll;
  }
  const split = iconAction('split-view', '拆分 Word 编辑窗口', () => {
    secondary.hidden = !secondary.hidden;
    split.setAttribute('aria-pressed', String(!secondary.hidden));
    synchronize.disabled = secondary.hidden;
    renderSplit();
  });
  const synchronize = iconAction('sync-scroll', '同步滚动', () => {
    sync = !sync;
    synchronize.setAttribute('aria-pressed', String(sync));
    if (sync) secondary.scrollTop = wrap.scrollTop;
  });
  synchronize.disabled = true;
  let syncWindow = false;
  let windowScroll;
  const standalone = iconAction('open-window', '在独立窗口打开 Word 文档', () => {
    void context.openWordWindow(ratio => {
      if (syncWindow && Number.isFinite(ratio)) {
        windowScroll = Math.round(ratio * (wrap.scrollHeight - wrap.clientHeight));
        wrap.scrollTop = windowScroll;
      }
    });
  });
  const syncStandalone = iconAction('sync-window', '同步独立窗口滚动', () => {
    syncWindow = !syncWindow;
    syncStandalone.setAttribute('aria-pressed', String(syncWindow));
  });
  const arrangements = iconSelect('windows', '重排文档窗口', [['', '重排窗口'], ['horizontal', '并排'], ['vertical', '上下'], ['cascade', '层叠']], '');
  arrangements.input.addEventListener('change', () => {
    if (arrangements.input.value) window.harnessDesktop.arrangeAuxiliary(arrangements.input.value);
    arrangements.input.value = '';
  });
  wrap.addEventListener('scroll', () => {
    if (sync && !secondary.hidden && Math.abs(wrap.scrollTop - secondary.scrollTop) > 1) secondary.scrollTop = wrap.scrollTop;
    if (syncWindow && wrap.scrollTop !== windowScroll) context.updateWordScroll(wrap.scrollTop / Math.max(1, wrap.scrollHeight - wrap.clientHeight));
    windowScroll = undefined;
  });
  secondary.addEventListener('scroll', () => {
    if (sync && Math.abs(wrap.scrollTop - secondary.scrollTop) > 1) wrap.scrollTop = secondary.scrollTop;
  });
  editor.on('update', renderSplit);
  const comparison = el('input');
  comparison.type = 'file';
  comparison.accept = '.docx,.txt,.md';
  comparison.hidden = true;
  comparison.addEventListener('change', async () => {
    const picked = comparison.files[0];
    comparison.value = '';
    if (!picked) return;
    const dialog = el('dialog', 'office-edit-dialog word-preview-dialog');
    dialog.setAttribute('aria-label', 'Word 并排比较');
    const status = el('div', 'office-muted', '正在打开对照文档…');
    dialog.append(el('h3', '', '并排比较'), status, action('关闭', () => dialog.close()));
    host.append(dialog);
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.showModal();
    try {
      const result = await context.importFile(picked);
      if (!dialog.open) return;
      const columns = el('div', 'word-compare-pages');
      const controls = el('div', 'word-preview-controls');
      let linked = true;
      const link = iconAction('sync-scroll', '同步比较滚动', () => {
        linked = !linked;
        link.setAttribute('aria-pressed', String(linked));
      });
      link.setAttribute('aria-pressed', 'true');
      const views = [[context.fileName(), getContent()], [picked.name, result.content]].map(([name, content]) => {
        const box = el('section');
        const view = el('div', 'word-preview-pages');
        view.append(renderWordPages(editor.schema, content));
        box.append(el('h4', '', name), view);
        columns.append(box);
        return view;
      });
      controls.append(link, iconAction('undo', '重置比较窗口位置', () => views.forEach(view => { view.scrollTop = 0; })));
      const expected = new WeakMap();
      for (const [index, view] of views.entries()) view.addEventListener('scroll', () => {
        if (!linked || view.scrollTop === expected.get(view)) return;
        const other = views[1 - index];
        const progress = view.scrollTop / Math.max(1, view.scrollHeight - view.clientHeight);
        other.scrollTop = progress * (other.scrollHeight - other.clientHeight);
        expected.set(other, other.scrollTop);
      });
      status.replaceWith(controls, columns);
    } catch (error) {
      status.textContent = error.message || '无法读取对照文档。';
    }
  });
  function pagePreview() {
    const dialog = el('dialog', 'office-edit-dialog word-preview-dialog');
    dialog.setAttribute('aria-label', 'Word 分页预览');
    const pages = el('div', 'word-preview-pages word-preview-multi');
    const controls = el('div', 'word-preview-controls');
    const toggle = iconSelect('page-preview', '预览布局', [['single', '单页'], ['multi', '多页']], 'multi');
    toggle.input.addEventListener('change', () => pages.classList.toggle('word-preview-multi', toggle.input.value === 'multi'));
    controls.append(toggle.control, iconAction('close', '关闭分页预览', () => dialog.close()));
    pages.append(renderWordPages(editor.schema, getContent()));
    dialog.append(el('h3', '', '分页预览'), controls, pages);
    host.append(dialog);
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.showModal();
  }
  const options = [['word-eye', '护眼模式', 'reading'], ['word-ruler', '显示标尺', 'ruler'], ['word-grid', '显示网格线', 'grid-lines'],
    ['word-table-grid', '显示表格虚框', 'table-grid'], ['word-format-mark', '显示格式标记', 'pilcrow']]
    .map(([cls, label, icon]) => {
      const button = iconAction(icon, label, () => button.setAttribute('aria-pressed', String(wrap.classList.toggle(cls))));
      button.setAttribute('aria-pressed', 'false');
      return button;
    });
  return [
    toolGroup(change.control, zoom.control, iconAction('fit-width', '适应页宽', () => {
      const width = parseFloat(paper.style.getPropertyValue('--word-width')) || 780;
      paper.style.zoom = String(Math.min(1, (wrap.clientWidth - 35) / width));
    }), iconAction('fullscreen', '全屏显示正文', () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void wrap.requestFullscreen().catch(() => {});
    })),
    toolGroup(outlineButton.cloneNode(true), ...options),
    toolGroup(split, synchronize, iconAction('page-preview', 'Word 单页与多页预览', pagePreview),
      ...(context?.importFile ? [iconAction('compare-side', 'Word 并排比较', () => comparison.click()), comparison] : [])),
    ...(context?.openWordWindow && window.harnessDesktop?.openAuxiliary ? [toolGroup(standalone, syncStandalone, arrangements.control)] : []),
  ].map((group, index) => {
    if (index === 1) group.firstChild.addEventListener('click', () => {
      outlineButton.click();
      group.firstChild.setAttribute('aria-pressed', outlineButton.getAttribute('aria-pressed'));
    });
    return group;
  });
}

function renderWordPages(schema, content) {
  const pages = document.createDocumentFragment();
  const serializer = DOMSerializer.fromSchema(schema);
  let pageNumber = 0;
  for (const [sectionIndex, { settings, blocks }] of wordSections(content).entries()) {
    const split = [[]];
    for (const block of blocks) {
      if (block.type === 'pageBreak') split.push([]);
      else split.at(-1).push(block);
    }
    if (!sectionIndex || settings.restartPageNumbers) pageNumber = settings.pageNumberStart - 1;
    for (const [pageIndex, items] of split.entries()) {
      pageNumber++;
      const section = el('section', 'word-paper word-preview-page');
      section.setAttribute('aria-label', '第 ' + (sectionIndex + 1) + ' 节，第 ' + pageNumber + ' 页');
      const size = wordPaperSizes[settings.size];
      const wide = settings.orientation === 'landscape';
      const theme = wordThemes[settings.theme];
      section.style.setProperty('--page-aspect', (wide ? size.height : size.width) + ' / ' + (wide ? size.width : size.height));
      section.style.setProperty('--word-theme-font', '"' + theme.font + '"');
      section.style.setProperty('--word-theme-heading', theme.heading);
      section.style.setProperty('--word-theme-ink', theme.ink);
      section.style.backgroundColor = settings.background;
      section.style.borderColor = settings.border;
      if (settings.watermark) section.append(el('span', 'word-page-watermark', settings.watermark));
      const even = settings.evenDifferent && pageNumber % 2 === 0;
      const first = settings.firstDifferent && !pageIndex;
      const header = el('header', 'word-preview-header', first ? settings.firstHeader : even ? settings.evenHeader : settings.header);
      const footer = el('footer', 'word-preview-footer',
        [first ? settings.firstFooter : even ? settings.evenFooter : settings.footer, settings.pageNumbers ? String(pageNumber) : ''].filter(Boolean).join('　'));
      const body = el('div', 'tiptap');
      Object.assign(body.style, { columnCount: String(settings.columns), columnGap: '16px',
        padding: [settings.top, settings.right, settings.bottom, settings.left + settings.gutter].map(value => value * .7 + 'px').join(' ') });
      if (settings.vertical) body.style.writingMode = 'vertical-rl';
      const doc = schema.nodeFromJSON({ type: 'doc', content: items });
      body.append(serializer.serializeFragment(doc.content));
      for (const node of body.querySelectorAll('[data-word-deletion]')) node.remove();
      section.append(header, body, footer);
      pages.append(section);
    }
  }
  return pages;
}
