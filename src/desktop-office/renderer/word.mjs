import { uuidv4 } from 'lib0/random';
import { contextActions } from './context-actions.mjs';
import Collaboration from '@tiptap/extension-collaboration';
import { Editor } from '@tiptap/core';
import { wordExtensions } from '../word-schema.mjs';
import { action, editDialog, el, field, iconAction, iconColor, iconSelect, imageField, selectField, toolGroup, toolPages } from './ui.mjs';
import { officeLink, validColor } from '../model.mjs';
import { wordPageSettings, wordPaperSizes, wordThemes, wordNoteRules } from '../word-pages.mjs';
import { wordLayoutTools, wordReferenceTools, wordReviewTools, wordTracking, wordViews } from './word-tools.mjs';

const FONT_SIZES = [9, 10, 11, 12, 14, 16, 18, 22, 28, 36, 48];

export function wordEditor(host, file, save, toast, context, sharedDoc) {
  const tools = el('div', 'office-editor-toolbar');
  const paper = el('div', 'word-paper');
  const masthead = el('div', 'word-page-header');
  const foot = el('div', 'word-page-footer');
  const overlay = el('div', 'word-page-watermark');
  overlay.setAttribute('aria-hidden', 'true');
  const wrap = el('div', 'word-scroll');
  const statusBar = el('div', 'word-statusbar');
  const statusStats = el('span', 'word-statusbar-stats', '0 字 · 0 词 · 1 段 · 预计阅读 1 分钟');
  const statusZoom = el('span', 'word-statusbar-zoom', '缩放 100%');
  statusBar.append(statusStats, statusZoom);
  let lastPage;
  let formatPaintMarks = null;
  let focusMode = false;
  wrap.append(paper);
  host.append(tools, wrap, statusBar);
  const editor = new Editor({
    element: paper,
    injectCSS: false,
    extensions: sharedDoc ? [...wordExtensions.map(ext => ext.name === 'starterKit' ? ext.configure({ undoRedo:false }) : ext),
      Collaboration.configure({ document:sharedDoc })] : wordExtensions,
    ...(sharedDoc ? {} : { content:file.content }),
    editorProps: { attributes: { 'aria-label': 'Word 正文', tabindex: '0', role: 'textbox', 'aria-multiline': 'true', spellcheck: 'false' } },
    onUpdate: ({editor: changedEditor}) => {
      file.content = { ...file.content, ...changedEditor.getJSON() };
      save();
      updateWordStats();
    },
  });
  paper.addEventListener('keydown',event=>{
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && !event.isComposing && event.key.toLowerCase()==='f') {
      event.preventDefault();findReplace();
    }
  });
  paper.addEventListener('mouseup', () => {
    if (!formatPaintMarks || editor.state.selection.empty || file.content.review?.locked) return;
    const saved = formatPaintMarks;
    formatPaintMarks = null;
    formatPainterBtn.setAttribute('aria-pressed', 'false');
    paper.classList.remove('word-format-painter-active');
    let chain = editor.chain().focus().unsetAllMarks();
    if (saved.bold) chain = chain.setBold();
    if (saved.italic) chain = chain.setItalic();
    if (saved.underline) chain = chain.setUnderline();
    if (saved.strike) chain = chain.setStrike();
    if (saved.superscript) chain = chain.setMark('superscript');
    if (saved.subscript) chain = chain.setMark('subscript');
    if (saved.color) chain = chain.setColor(saved.color);
    if (saved.backgroundColor) chain = chain.setBackgroundColor(saved.backgroundColor);
    if (saved.fontSize) chain = chain.setFontSize(saved.fontSize);
    if (saved.fontFamily) chain = chain.setFontFamily(saved.fontFamily);
    chain.run();
    toast('已应用格式刷样式。');
  });
  contextActions(editor.view.dom, () => {
    if (!editor.isEditable || file.content.review?.locked || editor.isDestroyed) return {};
    return {
      undo: editor.can().undo() ? () => editor.chain().focus().undo().run() : null,
      redo: editor.can().redo() ? () => editor.chain().focus().redo().run() : null,
      bold: editor.can().toggleBold() ? () => editor.chain().focus().toggleBold().run() : null,
      italic: editor.can().toggleItalic() ? () => editor.chain().focus().toggleItalic().run() : null,
    };
  });
  editor.registerPlugin(wordTracking(() => file.content.review?.tracking === true));
  paper.prepend(masthead, overlay);
  paper.append(foot);
  drawPageSettings();
  const stylePicker = iconSelect('heading', '段落样式', [['0', '正文'], ['1', '标题 1'], ['2', '标题 2'], ['3', '标题 3']], '0');
  const style = stylePicker.input;
  style.addEventListener('change', () => {
    const level = Number(style.value);
    const chain = editor.chain().focus();
    (level ? chain.setHeading({ level }) : chain.setParagraph()).run();
  });
  const commands = [
    ['bold', '加粗', 'toggleBold', 'bold'], ['italic', '斜体', 'toggleItalic', 'italic'],
    ['underline', '下划线', 'toggleUnderline', 'underline'], ['strike', '删除线', 'toggleStrike', 'strike'],
    ['list', '项目符号', 'toggleBulletList', 'bulletList'], ['list-numbered', '编号列表', 'toggleOrderedList', 'orderedList'],
    ['quote', '引用段落', 'toggleBlockquote', 'blockquote'],
  ].map(([name, label, command, mark]) => ({
    control: iconAction(name, label, () => editor.chain().focus()[command]().run()), mark,
  }));
  const size = iconSelect('text-size', '字号', [['', '默认字号'], ...FONT_SIZES.map(n => [n + 'pt', n + ' 磅'])], '');
  function stepFontSize(delta) {
    const curStr = editor.getAttributes('textStyle').fontSize || '12pt';
    const cur = parseFloat(curStr) || 12;
    let idx = FONT_SIZES.findIndex(n => n >= cur);
    if (idx === -1) idx = FONT_SIZES.length - 1;
    const next = FONT_SIZES[Math.max(0, Math.min(FONT_SIZES.length - 1, idx + delta))];
    editor.chain().focus().setFontSize(next + 'pt').run();
  }
  const sizeDownBtn = action('A-', () => stepFontSize(-1), 'office-button office-step-btn');
  sizeDownBtn.title = '减小字号';
  sizeDownBtn.setAttribute('aria-label', '减小字号');
  const sizeUpBtn = action('A+', () => stepFontSize(1), 'office-button office-step-btn');
  sizeUpBtn.title = '增大字号';
  sizeUpBtn.setAttribute('aria-label', '增大字号');
  const formatPainterBtn = iconAction('format-painter', '格式刷（复制当前样式并刷选目标文字）', () => {
    if (formatPaintMarks) {
      formatPaintMarks = null;
      formatPainterBtn.setAttribute('aria-pressed', 'false');
      paper.classList.remove('word-format-painter-active');
      return;
    }
    const ts = editor.getAttributes('textStyle');
    formatPaintMarks = {
      bold: editor.isActive('bold'),
      italic: editor.isActive('italic'),
      underline: editor.isActive('underline'),
      strike: editor.isActive('strike'),
      superscript: editor.isActive('superscript'),
      subscript: editor.isActive('subscript'),
      color: ts.color || null,
      backgroundColor: ts.backgroundColor || null,
      fontSize: ts.fontSize || null,
      fontFamily: ts.fontFamily || null,
    };
    formatPainterBtn.setAttribute('aria-pressed', 'true');
    paper.classList.add('word-format-painter-active');
    toast('已吸取格式，请在正文中拖选文字应用。');
  });
  formatPainterBtn.setAttribute('aria-pressed', 'false');

  const taskListBtn = iconAction('rule', '待办清单', () => editor.chain().focus().toggleTaskList().run());
  const calloutBtn = iconAction('info', '插入提示框', () => {
    if (editor.isActive('callout')) {
      editor.chain().focus().lift('callout').run();
      return;
    }
    const wrapped = editor.chain().focus().wrapIn('callout', { tone: 'info' }).run();
    if (!wrapped) {
      insertBlock({ type: 'callout', attrs: { tone: 'info' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '提示内容' }] }] });
    }
  });
  const codeBlockBtn = iconAction('code', '代码块', () => editor.chain().focus().toggleCodeBlock().run());
  const mathBtn = iconAction('sigma', '插入 LaTeX 数学公式', insertMathFormula);

  const font = iconSelect('font', '字体', [
    ['', '默认字体'], ['Microsoft YaHei', '微软雅黑'], ['PingFang SC', '苹方'], ['SimSun', '宋体'],
    ['Arial', 'Arial'], ['Times New Roman', 'Times New Roman'], ['Menlo', 'Menlo'],
  ], '');
  font.input.addEventListener('change', () => {
    const chain = editor.chain().focus();
    (font.input.value ? chain.setFontFamily(font.input.value) : chain.unsetFontFamily()).run();
  });
  const vertical = [['superscript', '上标'], ['subscript', '下标']].map(([mark, label]) =>
    ({ mark, control: iconAction(mark, label, () => editor.chain().focus().toggleMark(mark).run()) }));
  size.input.addEventListener('change', () => {
    const chain = editor.chain().focus();
    (size.input.value ? chain.setFontSize(size.input.value) : chain.unsetFontSize()).run();
  });
  const color = iconColor('text', '文字颜色', '#0f172a');
  color.input.addEventListener('input', () => editor.chain().focus().setColor(color.input.value).run());
  const highlight = iconColor('highlight', '文字底色', '#fef08a');
  highlight.input.addEventListener('input', () => editor.chain().focus().setBackgroundColor(highlight.input.value).run());
  const align = iconSelect('align', '段落对齐',
    [['left', '左对齐'], ['center', '居中'], ['right', '右对齐'], ['justify', '两端对齐']], 'left');
  align.input.addEventListener('change', () => editor.chain().focus().setTextAlign(align.input.value).run());
  const zoomSelect = iconSelect('page-zoom', '页面缩放', [
    ['0.75', '75%'], ['0.9', '90%'], ['1', '100%'], ['1.15', '115%'], ['1.25', '125%'], ['1.5', '150%'], ['2', '200%'],
  ], '1');
  zoomSelect.input.addEventListener('change', () => {
    const z = Number(zoomSelect.input.value) || 1;
    paper.style.setProperty('--word-zoom', String(z));
    paper.style.zoom = String(z);
    statusZoom.textContent = '缩放 ' + Math.round(z * 100) + '%';
  });
  const focusModeBtn = iconAction('focus', '专注写作模式', () => {
    focusMode = !focusMode;
    host.classList.toggle('word-focus-mode', focusMode);
    focusModeBtn.setAttribute('aria-pressed', String(focusMode));
  });
  focusModeBtn.setAttribute('aria-pressed', 'false');
  const exportMdBtn = iconAction('markdown', '导出 Markdown (.md)', exportMarkdownFile);
  const printPdfBtn = iconAction('print', '打印 / 导出 PDF', () => window.print());

  const image = imageField((src, alt) => {
    if (!editor.isDestroyed) editor.chain().focus().setImage({ src, alt }).run();
  }, toast);
  const tableTools = [
    iconAction('row', '在表格中添加一行', () => editor.chain().focus().addRowAfter().run()),
    iconAction('column', '在表格中添加一列', () => editor.chain().focus().addColumnAfter().run()),
    iconAction('row-remove', '删除当前表格行', () => editor.chain().focus().deleteRow().run()),
    iconAction('column-remove', '删除当前表格列', () => editor.chain().focus().deleteColumn().run()),
    iconAction('remove', '删除表格', () => editor.chain().focus().deleteTable().run()),
  ];
  const tableGroup = toolGroup(...tableTools);
  const undo = iconAction('undo', '撤销', () => editor.chain().focus().undo().run());
  const redo = iconAction('redo', '重做', () => editor.chain().focus().redo().run());
  const tableCommands = [
    iconAction('merge', '合并选定表格单元格', () => {
      if (!editor.chain().focus().mergeCells().run()) toast('请先选中相邻的表格单元格。');
    }),
    iconAction('split', '拆分表格单元格', () => editor.chain().focus().splitCell().run()),
    iconAction('header-row', '切换表头行', () => editor.chain().focus().toggleHeaderRow().run()),
    iconAction('header-column', '切换表头列', () => editor.chain().focus().toggleHeaderColumn().run()),
  ];
  const outline = el('nav', 'word-outline');
  outline.setAttribute('aria-label', '文档大纲');
  outline.hidden = true;
  const outlineButton = iconAction('outline', '显示或隐藏文档大纲', () => {
    outline.hidden = !outline.hidden;
    outlineButton.setAttribute('aria-pressed', String(!outline.hidden));
    refreshOutline();
  });
  outlineButton.setAttribute('aria-pressed', 'false');
  wrap.before(outline);
  const layoutCommands = wordLayoutTools(host, editor, activeSettings, patch => applyPageSettings(patch, 'section'), insertBlock, toast);
  const references = wordReferenceTools(host, editor, insertBlock, editFootnote, toast, context, editNoteSeparators);
  const review = wordReviewTools(host, editor, wrap, () => file.content, patch => {
    file.content.review = { ...file.content.review, ...patch };
    review.refresh();
    save();
  }, toast, context);
  const views = wordViews(host, wrap, paper, editor, outlineButton, context, () => file.content);
  toolPages(tools, [
    ['文字格式', 'text-format', toolGroup(undo, redo, formatPainterBtn),
      toolGroup(stylePicker.control, size.control, sizeDownBtn, sizeUpBtn, ...commands.slice(0, 4).map(item => item.control))],
    ['段落与颜色', 'paragraph',
      toolGroup(align.control, iconAction('indent', '段落缩进与行距', paragraphLayout), ...commands.slice(4).map(item => item.control), taskListBtn),
      toolGroup(color.control, highlight.control, iconAction('clear-format', '清除文字格式', () => editor.chain().focus().unsetAllMarks().run()))],
    ['字体与字符', 'type-case', toolGroup(font.control, ...vertical.map(item => item.control))],
    ['插入与导航', 'insert', toolGroup(iconAction('image-add', '插入图片', () => image.click()), image,
      calloutBtn, codeBlockBtn, mathBtn,
      iconAction('divider', '插入分隔线', () => editor.chain().focus().setHorizontalRule().run()),
      iconAction('link', '编辑超链接', editLink), iconAction('footnote', '插入或编辑脚注', () => editFootnote()),
      iconAction('replace', '查找与替换', findReplace), outlineButton)],
    ['表格', 'grid', toolGroup(iconAction('table', '插入表格', insertTable)),
      tableGroup, toolGroup(...tableCommands)],
    ['页面设置', 'page', toolGroup(iconAction('margins', '纸张与页边距', editPageSettings),
      iconAction('page-break', '插入分页符', insertPageBreak),
      iconAction('header-footer', '页眉、页脚与页码', editPageText), iconAction('palette', '编辑 Word 主题', editTheme),
      iconAction('chapters', '章节导航', navigateSections)), ...layoutCommands.groups],
    ['引用', 'book', ...references.groups],
    ['审阅', 'review', ...review.groups],
    ['视图', 'eye', toolGroup(zoomSelect.control, focusModeBtn, exportMdBtn, printPdfBtn), ...views],
  ]);
  for (const button of tools.querySelectorAll('button')) button.addEventListener('mousedown', event => {
    if (!button.closest('.office-tool-pager')) event.preventDefault();
  });
  tools.addEventListener('click', event => {
    if (file.content.review?.locked && event.target.closest('.office-tool-page') &&
        !['审阅','视图'].includes(event.target.closest('.office-tool-page').dataset.toolSection)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      toast('文档已定稿，可在审阅页解除定稿。');
    }
  }, true);
  tools.addEventListener('change', event => {
    if (file.content.review?.locked && event.target.closest('.office-tool-page') &&
        !['审阅','视图'].includes(event.target.closest('.office-tool-page').dataset.toolSection)) {
      event.stopImmediatePropagation();
      refreshTools();
      toast('文档已定稿，可在审阅页解除定稿。');
    }
  }, true);

  function insertMathFormula() {
    const mode = selectField('公式类型', [['inline', '行内公式'], ['block', '块级公式']], 'inline');
    const expr = field('input', 'LaTeX 公式', 'E = mc^2');
    expr.maxLength = 500;
    editDialog(host, '插入 LaTeX 数学公式', [['公式类型', mode], ['LaTeX 表达式', expr]], () => {
      const latex = expr.value.trim();
      if (!latex) return '请输入公式内容。';
      if (mode.value === 'block') insertBlock({ type: 'mathBlock', attrs: { latex } });
      else editor.chain().focus().insertContent({ type: 'mathInline', attrs: { latex } }).run();
    }, '插入');
  }

  function exportMarkdownFile() {
    const lines = [];
    const walk = (node) => {
      if (!node) return;
      if (node.type === 'heading') lines.push('#'.repeat(node.attrs?.level || 1) + ' ' + extractText(node));
      else if (node.type === 'paragraph') lines.push(extractText(node));
      else if (node.type === 'blockquote') lines.push('> ' + extractText(node).replace(/\n/g, '\n> '));
      else if (node.type === 'codeBlock') lines.push('```\n' + extractText(node) + '\n```');
      else if (node.type === 'bulletList') (node.content || []).forEach(li => lines.push('- ' + extractText(li)));
      else if (node.type === 'orderedList') (node.content || []).forEach((li, i) => lines.push(`${i + 1}. ` + extractText(li)));
      else if (node.type === 'taskList') (node.content || []).forEach(li => lines.push(`- [${li.attrs?.checked ? 'x' : ' '}] ` + extractText(li)));
      else if (node.type === 'callout') lines.push('> [!NOTE]\n> ' + extractText(node).replace(/\n/g, '\n> '));
      else if (node.type === 'mathBlock') lines.push('$$\n' + (node.attrs?.latex || '') + '\n$$');
      else if (node.type === 'horizontalRule') lines.push('---');
      else if (Array.isArray(node.content)) node.content.forEach(walk);
    };
    const extractText = (n) => {
      if (!n) return '';
      if (n.type === 'text') return n.text || '';
      if (n.type === 'mathInline') return '$' + (n.attrs?.latex || '') + '$';
      if (n.type === 'hardBreak') return '\n';
      return (n.content || []).map(extractText).join('');
    };
    walk(editor.getJSON());
    const blob = new Blob([lines.join('\n\n')], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (file.name || 'document').replace(/\.[^.]+$/, '') + '.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('已导出 Markdown 文件。');
  }

  function updateWordStats() {
    const text = editor.state.doc.textBetween(0, editor.state.doc.content.size, '\n', ' ');
    const chars = text.replace(/\s+/g, '').length;
    const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length;
    const latinWords = (text.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9_'-]+/g) || []).length;
    const words = cjk + latinWords;
    let paragraphs = 0;
    editor.state.doc.descendants(node => {
      if (['paragraph', 'heading'].includes(node.type.name) && node.textContent.trim()) paragraphs++;
    });
    const mins = Math.max(1, Math.ceil(words / 260));
    statusStats.textContent = `${chars} 字符 · ${words} 词 · ${Math.max(1, paragraphs)} 段 · 预计阅读 ${mins} 分钟`;
  }

  function insertTable() {
    const rows = field('input', '行数', '3');
    const columns = field('input', '列数', '3');
    for (const input of [rows, columns]) {
      input.type = 'number';
      input.min = '1';
      input.max = input === rows ? '50' : '20';
      input.required = true;
    }
    const header = field('input', '包含表头');
    header.type = 'checkbox';
    header.checked = true;
    editDialog(host, '插入表格', [['行数', rows], ['列数', columns], ['包含表头', header]], () => {
      editor.chain().focus().insertTable({ rows: rows.valueAsNumber, cols: columns.valueAsNumber, withHeaderRow: header.checked }).run();
    }, '插入');
  }
  function paragraphLayout() {
    const attributes = editor.getAttributes(editor.isActive('heading') ? 'heading' : 'paragraph');
    const indent = selectField('首行缩进', [0, 1, 2, 3, 4].map(n => [String(n), n ? n + ' 字符' : '无缩进']), String(attributes.indent ?? 0));
    const spacing = selectField('段落行距', ['', 1, 1.15, 1.5, 2, 3].map(n => [String(n), n ? n + ' 倍' : '默认行距']), String(attributes.lineSpacing ?? ''));
    editDialog(host, '段落缩进与行距', [['首行缩进', indent], ['行距', spacing]], () => {
      const { from, to } = editor.state.selection;
      const tr = editor.state.tr;
      editor.state.doc.nodesBetween(from, to, (node, pos) => {
        if (['paragraph', 'heading'].includes(node.type.name)) {
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: Number(indent.value), lineSpacing: spacing.value ? Number(spacing.value) : null });
        }
      });
      if (tr.docChanged) editor.view.dispatch(tr);
      editor.commands.focus();
    });
  }
  function editFootnote(id, kind = 'footnote') {
    const label = kind === 'footnote' ? '脚注' : '尾注';
    const { selection } = editor.state;
    let node = selection.node?.type.name === kind ? selection.node : selection.$from.nodeBefore;
    let pos = selection.node === node ? selection.from : selection.from - 1;
    if (id) editor.state.doc.descendants((item, offset) => {
      if (item.type.name === kind && item.attrs.id === id) { node = item; pos = offset; }
    });
    const existing = node?.type.name === kind;
    const note = field('textarea', label + '内容', existing ? node.attrs.text : '');
    note.maxLength = 2000;
    editDialog(host, (existing ? '编辑' : '插入') + label, [[label + (existing ? '内容（留空删除）' : '内容'), note]], () => {
      const text = note.value.trim();
      if (!text) {
        if (!existing) return '请输入' + label + '内容。';
        editor.view.dispatch(editor.state.tr.delete(pos, pos + 1));
      } else if (existing) editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, text }));
      else editor.chain().focus().insertContentAt(selection.to, { type: kind, attrs: { id: uuidv4(), text } }).run();
    });
  }
  paper.addEventListener('dblclick', event => {
    const note = event.target.closest?.('[data-footnote-id],[data-endnote-id]');
    if (note && !file.content.review?.locked) editFootnote(note.dataset.footnoteId ?? note.dataset.endnoteId, note.dataset.endnoteId ? 'endnote' : 'footnote');
  });
  function insertPageBreak() { insertBlock({ type: 'pageBreak' }); }
  function insertBlock(block) {
    const { $from } = editor.state.selection;
    const position = $from.depth > 1 ? $from.after(1) : null;
    const chain = editor.chain().focus();
    if (position === editor.state.doc.content.size) chain.insertContentAt(position, [...(Array.isArray(block) ? block : [block]), { type: 'paragraph' }]).run();
    else if (position !== null) chain.insertContentAt(position, block).run();
    else chain.insertContent(block).run();
  }
  function currentSection() {
    const target = editor.state.selection.from;
    let section = { index: 0 };
    editor.state.doc.forEach((node, pos) => {
      if (pos <= target && node.type.name === 'wordBlock' && node.attrs.kind === 'section') section = { node, pos, index: section.index + 1 };
    });
    return section;
  }
  function activeSettings() {
    return wordPageSettings({ ...file.content.pageSettings, ...currentSection().node?.attrs.settings });
  }
  function applyPageSettings(patch, scope) {
    const { node, pos } = currentSection();
    const tr = editor.state.tr.setMeta('wordReview', true);
    const revision = (stored, before) => stored ?? (file.content.review?.tracking ? { id: uuidv4(), created: Date.now(), before } : null);
    if (node && scope === 'section') {
      const before = node.attrs.settings;
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, settings: { ...before, ...patch },
        sectionRevision: revision(node.attrs.sectionRevision, before) });
    } else {
      const before = file.content.pageSettings;
      file.content.pageSettingsRevision = revision(file.content.pageSettingsRevision, before ?? null);
      file.content.pageSettings = { ...wordPageSettings(before), ...patch };
      if (scope === 'all') editor.state.doc.forEach((block, offset) => {
        const settings = block.attrs.settings;
        if (block.type.name !== 'wordBlock' || block.attrs.kind !== 'section' || !settings ||
            !Object.keys(patch).some(key => Object.hasOwn(settings, key))) return;
        const retained = Object.fromEntries(Object.entries(settings).filter(([key]) => !Object.hasOwn(patch, key)));
        tr.setNodeMarkup(offset, undefined, { ...block.attrs, settings: retained,
          sectionRevision: revision(block.attrs.sectionRevision, settings) });
      });
    }
    if (tr.docChanged) editor.view.dispatch(tr);
    else save();
    drawPageSettings();
    layoutCommands.refresh();
  }
  function drawPageSettings() {
    const section = currentSection();
    const settings = activeSettings();
    lastPage = JSON.stringify([section.index, settings]);
    paper.dataset.wordSection = String(section.index + 1);
    const dimensions = wordPaperSizes[settings.size];
    const landscape = settings.orientation === 'landscape';
    const width = landscape ? dimensions.height : dimensions.width;
    const height = landscape ? dimensions.width : dimensions.height;
    paper.classList.toggle('word-paper-custom', Boolean(file.content.pageSettings || section.node?.attrs.settings));
    paper.style.setProperty('--word-width', (width * 780 / 11906) + 'px');
    paper.style.setProperty('--word-height', (height * 780 / 11906) + 'px');
    for (const side of ['top', 'right', 'bottom', 'left']) paper.style.setProperty('--word-' + side,
      ((settings[side] + (side === 'left' ? settings.gutter : 0)) * 2.5) + 'px');
    paper.style.setProperty('--word-columns', String(settings.columns));
    const theme = wordThemes[wordPageSettings(file.content.pageSettings).theme];
    paper.style.setProperty('--word-theme-font', '"' + theme.font + '"');
    paper.style.setProperty('--word-theme-heading', theme.heading);
    paper.style.setProperty('--word-theme-ink', theme.ink);
    masthead.textContent = settings.header;
    foot.textContent = [settings.footer, settings.pageNumbers ? String(settings.pageNumberStart) : ''].filter(Boolean).join('　');
    for (const [cls, enabled] of [['word-vertical', settings.vertical], ['word-manuscript', settings.manuscript], ['word-number-lines', settings.lineNumbers]]) paper.classList.toggle(cls, enabled);
    paper.style.backgroundColor = settings.background;
    paper.style.setProperty('--word-page-border', settings.border || 'transparent');
    overlay.textContent = settings.watermark;
    overlay.hidden = !settings.watermark;
    masthead.hidden = !masthead.textContent;
    foot.hidden = !foot.textContent;
  }
  function editTheme() {
    const active = wordPageSettings(file.content.pageSettings).theme;
    const theme = selectField('Word 主题', Object.entries(wordThemes).map(([id, value]) => [id, value.label]), active);
    editDialog(host, 'Word 主题', [['主题', theme]], () => applyPageSettings({ theme: theme.value }, 'all'));
  }
  function editNoteSeparators() {
    const settings = wordPageSettings(file.content.pageSettings);
    const foot = selectField('脚注分隔线', Object.entries(wordNoteRules), settings.footnoteRule);
    const end = selectField('尾注分隔线', Object.entries(wordNoteRules), settings.endnoteRule);
    editDialog(host, '脚注与尾注分隔线', [['脚注', foot], ['尾注', end]], () =>
      applyPageSettings({ footnoteRule: foot.value, endnoteRule: end.value }, 'all'));
  }
  function navigateSections() {
    const options = [['1', '第 1 节']];
    const offsets = [1];
    editor.state.doc.forEach((node, pos) => {
      if (node.type.name !== 'wordBlock' || node.attrs.kind !== 'section') return;
      offsets.push(pos + node.nodeSize + 1);
      options.push([String(offsets.length), '第 ' + offsets.length + ' 节']);
    });
    const section = selectField('选择章节', options, String(currentSection().index + 1));
    editDialog(host, '章节导航', [['章节', section]], () => {
      editor.commands.focus(Math.min(offsets[Number(section.value) - 1], editor.state.doc.content.size));
    }, '跳转');
  }
  function editPageSettings() {
    const settings = activeSettings();
    const target = scopePicker();
    const paper = selectField('纸张大小', Object.entries(wordPaperSizes).map(([key, size]) => [key, size.label]), settings.size);
    const orientation = selectField('纸张方向', [['portrait', '纵向'], ['landscape', '横向']], settings.orientation);
    const columns = selectField('正文分栏', [['1', '一栏'], ['2', '两栏'], ['3', '三栏']], String(settings.columns));
    const margins = [['top', '上边距'], ['bottom', '下边距'], ['left', '左边距'], ['right', '右边距']].map(([key, label]) => {
      const input = field('input', label, String(settings[key]));
      Object.assign(input, { type: 'number', min: '8', max: '50', step: 'any', required: true });
      return [key, label, input];
    });
    const gutter = field('input', '装订线毫米', String(settings.gutter));
    Object.assign(gutter, { type: 'number', min: '0', max: '35', step: 'any', required: true });
    editDialog(host, '纸张与页边距', [['应用范围', target], ['纸张大小', paper], ['纸张方向', orientation], ['正文分栏', columns], ['装订线（毫米）', gutter],
      ...margins.map(([, label, input]) => [label + '（毫米）', input])], () => {
      const values = Object.fromEntries(margins.map(([key, , input]) => [key, input.valueAsNumber]));
      const width = wordPaperSizes[paper.value][orientation.value === 'portrait' ? 'width' : 'height'] / 1440 * 25.4;
      if (width - values.left - values.right - gutter.valueAsNumber < Number(columns.value) * 26) return '正文区太窄，请减小边距或减少分栏。';
      applyPageSettings({ ...values, size: paper.value, orientation: orientation.value,
        columns: Number(columns.value), gutter: gutter.valueAsNumber }, target.value);
    });
  }
  function editPageText() {
    const settings = activeSettings();
    const target = scopePicker();
    const header = field('input', '页眉文字', settings.header);
    const footer = field('input', '页脚文字', settings.footer);
    header.maxLength = footer.maxLength = 250;
    const pageNumbers = field('input', '显示页码');
    pageNumbers.type = 'checkbox';
    pageNumbers.checked = settings.pageNumbers;
    const start = field('input', '页码起始值', String(settings.pageNumberStart));
    Object.assign(start, { type: 'number', min: '1', max: '9999', required: true });
    const first = check('首页不同', settings.firstDifferent), even = check('奇偶页不同', settings.evenDifferent);
    const restart = check('本节重新编号', settings.restartPageNumbers);
    const variants = [['firstHeader', '首页页眉'], ['firstFooter', '首页页脚'], ['evenHeader', '偶数页页眉'], ['evenFooter', '偶数页页脚']]
      .map(([key, name]) => { const input = field('input', name, settings[key]); input.maxLength = 250; return { key, name, input }; });
    editDialog(host, '页眉、页脚与页码', [['应用范围', target], ['页眉文字', header], ['页脚文字', footer], ['显示页码', pageNumbers], ['起始页码', start],
      ['本节重新编号', restart], ['首页不同', first], ['奇偶页不同', even], ...variants.map(({ name, input }) => [name, input])], () => {
      applyPageSettings({ header: header.value, footer: footer.value, pageNumbers: pageNumbers.checked,
        pageNumberStart: start.valueAsNumber, restartPageNumbers: restart.checked, firstDifferent: first.checked, evenDifferent: even.checked,
        ...Object.fromEntries(variants.map(({ key, input }) => [key, input.value])) }, target.value);
    });
  }
  function scopePicker() {
    const { index } = currentSection();
    return selectField('页面设置应用范围', [['section', '当前第 ' + (index + 1) + ' 节'], ['all', '整份文档']], 'section');
  }
  function check(label, checked) {
    const input = field('input', label);
    input.type = 'checkbox';
    input.checked = checked;
    return input;
  }
  function editLink() {
    const url = field('input', '链接地址', editor.getAttributes('link').href ?? '');
    editDialog(host, '编辑超链接', [['链接地址', url]], () => {
      const href = officeLink(url.value);
      if (url.value.trim() && !href) return '请输入完整的 HTTP、HTTPS 或 mailto 链接。';
      const chain = editor.chain().focus().extendMarkRange('link');
      if (!href) chain.unsetLink().run();
      else if (editor.state.selection.empty && !editor.isActive('link')) {
        chain.insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run();
      } else chain.setLink({ href }).run();
    });
  }
  function findReplace() {
    const query = field('input', '查找内容', editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, ' '));
    const replacement = field('input', '替换为');
    let nextPosition = editor.state.selection.empty ? editor.state.selection.from : editor.state.selection.to;
    const { dialog, status, buttons } = editDialog(host, '查找与替换', [['查找内容', query], ['替换为', replacement]], () => {
      const matches = findMatches(query.value);
      if (!matches.length) return '未找到匹配的文字。';
      const tr = editor.state.tr;
      for (const { from, to } of matches.reverse()) tr.insertText(replacement.value, from, to);
      editor.view.dispatch(tr);
      toast('已替换 ' + matches.length + ' 处。');
    }, '全部替换');
    query.addEventListener('input', () => { nextPosition = 0; status.textContent = ''; });
    buttons.prepend(action('查找下一处', () => {
      const matches = findMatches(query.value);
      if (!matches.length) { status.textContent = '未找到匹配的文字。'; return; }
      const match = matches.find(item => item.from >= nextPosition) ?? matches[0];
      nextPosition = match.to;
      editor.commands.setTextSelection(match);
      const { node } = editor.view.domAtPos(match.from);
      (node instanceof HTMLElement ? node : node.parentElement)?.scrollIntoView({ block: 'nearest' });
      dialog.close();
      editor.commands.focus();
      toast('已选中匹配文字。');
    }));
    buttons.prepend(action('替换下一处', () => {
      const point = editor.state.selection.from;
      const matches = findMatches(query.value);
      const match = matches.find(item => item.from >= Math.max(point, nextPosition)) ?? matches[0];
      if (!match) { status.textContent = '未找到匹配的文字。'; return; }
      editor.view.dispatch(editor.state.tr.insertText(replacement.value, match.from, match.to));
      nextPosition = match.from + replacement.value.length;
      status.textContent = '已替换 1 处。';
    }));
  }
  function findMatches(query) {
    if (!query) return [];
    const matches = [];
    editor.state.doc.descendants((node, position) => {
      if (!node.isTextblock) return;
      const value = node.textBetween(0, node.content.size, '', '\u0000');
      for (let offset = value.indexOf(query); offset !== -1; offset = value.indexOf(query, offset + query.length)) {
        matches.push({ from: position + 1 + offset, to: position + 1 + offset + query.length });
      }
      return false;
    });
    return matches;
  }
  function refreshOutline() {
    if (outline.hidden) return;
    const headings = [];
    editor.state.doc.descendants((node, offset) => {
      if (node.type.name !== 'heading' || !node.textContent) return;
      const heading = action(node.textContent, () => editor.chain().focus().setTextSelection(offset + 1).scrollIntoView().run());
      heading.dataset.level = String(node.attrs.level);
      headings.push(heading);
    });
    outline.replaceChildren(...(headings.length ? headings : [el('span', 'office-muted', '暂无标题')]));
  }
  function refreshTools() {
    for (const { control, mark } of [...commands, ...vertical]) control.setAttribute('aria-pressed', String(editor.isActive(mark)));
    taskListBtn.setAttribute('aria-pressed', String(editor.isActive('taskList')));
    calloutBtn.setAttribute('aria-pressed', String(editor.isActive('callout')));
    codeBlockBtn.setAttribute('aria-pressed', String(editor.isActive('codeBlock')));
    style.value = String([1, 2, 3].find(level => editor.isActive('heading', { level })) ?? 0);
    align.input.value = ['center', 'right', 'justify'].find(textAlign => editor.isActive({ textAlign })) ?? 'left';
    const current = editor.getAttributes('textStyle');
    size.input.value = current.fontSize ?? '';
    font.input.value = current.fontFamily ?? '';
    color.sync(validColor(current.color, '#0f172a'));
    highlight.sync(validColor(current.backgroundColor, '#fef08a'));
    const inTable = editor.isActive('table');
    for (const control of [...tableTools, ...tableCommands]) control.disabled = !inTable;
    tableCommands[1].disabled = !editor.can().splitCell();
    undo.disabled = !editor.can().undo();
    redo.disabled = !editor.can().redo();
  }
  editor.on('transaction', refreshTools);
  editor.on('transaction', () => {
    if (lastPage !== JSON.stringify([currentSection().index, activeSettings()])) {
      drawPageSettings();
      layoutCommands.refresh();
    }
  });
  editor.on('update', () => { refreshOutline(); references.refresh(); });
  layoutCommands.refresh();
  references.refresh();
  review.refresh();
  refreshTools();
  updateWordStats();
  return {
    destroy: () => editor.destroy(),
    refresh(focus) {
      const top = wrap.scrollTop;
      const position = editor.state.selection.from;
      if (!sharedDoc) editor.chain().setContent(file.content, { emitUpdate: false }).command(({ tr }) => {
        tr.setMeta('addToHistory', false);
        return true;
      }).run();
      drawPageSettings();
      layoutCommands.refresh();
      references.refresh();
      review.refresh();
      refreshOutline();
      updateWordStats();
      editor.commands.setTextSelection(Math.max(1, Math.min(position, editor.state.doc.content.size - 1)));
      wrap.scrollTop = top;
      if (Number.isInteger(focus?.block)) editor.view.dom.children[focus.block]?.scrollIntoView({ block: 'nearest' });
    },
  };
}
