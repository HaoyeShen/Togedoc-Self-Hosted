import StarterKit from '@tiptap/starter-kit';
import { Extension, Mark, Node, InputRule } from '@tiptap/core';
import Image from '@tiptap/extension-image';
import TextAlign from '@tiptap/extension-text-align';
import { TableKit } from '@tiptap/extension-table';
import { BackgroundColor, Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style';
import katex from 'katex';

const HEX_COLOR = /^#[0-9a-f]{3,6}$/i;
const SAFE_WIDTH = /^(?:100|[1-9][0-9]?)%$/;

function normalizeHexColor(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (HEX_COLOR.test(trimmed)) return trimmed.toLowerCase();
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i.exec(trimmed);
  if (!rgb) return null;
  const parts = rgb.slice(1).map(Number);
  if (parts.some(n => n > 255)) return null;
  return '#' + parts.map(n => n.toString(16).padStart(2, '0')).join('');
}

function renderKatexHtml(latex, displayMode) {
  const source = String(latex || '').trim();
  if (!source) return '<span class="word-math-empty">' + (displayMode ? '点击编辑块级公式' : '公式') + '</span>';
  try {
    return katex.renderToString(source, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
    });
  } catch {
    return '<span class="word-math-fallback"></span>';
  }
}

const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  parseHTML: () => [{ tag: 'hr[data-word-page-break]', priority: 100 }],
  renderHTML: () => ['hr', { 'data-word-page-break': '', 'aria-label': '分页符' }],
});

const Footnote = Node.create({
  name: 'footnote',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() {
    return {
      id: { default: '', parseHTML: element => element.getAttribute('data-footnote-id') },
      text: { default: '', parseHTML: element => element.getAttribute('data-footnote-text') },
    };
  },
  parseHTML: () => [{ tag: 'sup[data-footnote-id]', priority: 110 }],
  renderHTML: ({ node }) => ['sup', {
    'data-footnote-id': node.attrs.id, 'data-footnote-text': node.attrs.text, title: node.attrs.text, 'aria-label': '脚注 ' + node.attrs.text,
  }],
});

const Endnote = Footnote.extend({
  name: 'endnote',
  parseHTML: () => [{ tag: 'sup[data-endnote-id]', priority: 110 }],
  renderHTML: ({ node }) => ['sup', { 'data-endnote-id': node.attrs.id, 'data-endnote-text': node.attrs.text, title: node.attrs.text, 'aria-label': '尾注 ' + node.attrs.text }],
});

const WordBlock = Node.create({
  name: 'wordBlock',
  group: 'block',
  atom: true,
  addAttributes() {
    return { kind: { default: 'toc' }, title: { default: '' }, subtitle: { default: '' }, level: { default: 3 }, mode: { default: 'nextPage' },
      settings: { default: null, rendered: false }, sectionRevision: { default: null, rendered: false } };
  },
  renderHTML: ({ node }) => ['div', { 'data-word-block': node.attrs.kind, 'data-word-title': node.attrs.title,
    'data-word-subtitle': node.attrs.subtitle, 'data-word-level': node.attrs.level, 'data-word-mode': node.attrs.mode }, node.attrs.title || '引用'],
});

const WordReference = Node.create({
  name: 'wordReference',
  group: 'inline', inline: true, atom: true,
  addAttributes() { return { anchor: { default: '' }, label: { default: '' } }; },
  renderHTML: ({ node }) => ['span', { 'data-word-reference': node.attrs.anchor }, node.attrs.label || '交叉引用'],
});

const WordReviewMark = (name, attr) => Mark.create({
  name,
  inclusive: false,
  addAttributes() {
    return { id: { default: '' }, text: { default: '' }, created: { default: 0 } };
  },
  renderHTML: ({ mark }) => ['span', { [attr]: mark.attrs.id, ...(mark.attrs.text ? { title: mark.attrs.text } : {}) }, 0],
});

const verticalMark = (name, tag, excludes) => Mark.create({
  name, excludes,
  parseHTML: () => [{ tag }],
  renderHTML: () => [tag, 0],
});

const TaskList = Node.create({
  name: 'taskList',
  group: 'block list',
  content: 'taskItem+',
  parseHTML: () => [{ tag: 'ul[data-type="taskList"]', priority: 60 }],
  renderHTML: () => ['ul', { 'data-type': 'taskList', class: 'word-task-list' }, 0],
  addCommands() {
    return {
      toggleTaskList: () => ({ commands }) => commands.toggleList(this.name, 'taskItem'),
    };
  },
});

const TaskItem = Node.create({
  name: 'taskItem',
  content: 'paragraph block*',
  defining: true,
  addAttributes() {
    return {
      checked: {
        default: false,
        keepOnSplit: false,
        parseHTML: element => element.getAttribute('data-checked') === 'true',
        renderHTML: attrs => ({ 'data-checked': attrs.checked ? 'true' : 'false' }),
      },
    };
  },
  parseHTML: () => [{ tag: 'li[data-type="taskItem"]', priority: 60 }],
  renderHTML: ({ node, HTMLAttributes }) => [
    'li',
    { ...HTMLAttributes, 'data-type': 'taskItem', 'data-checked': node.attrs.checked ? 'true' : 'false', class: 'word-task-item' },
    0,
  ],
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const li = document.createElement('li');
      li.className = 'word-task-item';
      li.setAttribute('data-type', 'taskItem');
      li.setAttribute('data-checked', node.attrs.checked ? 'true' : 'false');

      const label = document.createElement('label');
      label.className = 'word-task-checkbox';
      label.contentEditable = 'false';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = Boolean(node.attrs.checked);
      checkbox.setAttribute('aria-label', '完成待办');
      checkbox.addEventListener('mousedown', (event) => {
        // Keep ProseMirror focus & caret position intact when toggling a task checkbox.
        event.preventDefault();
      });
      checkbox.addEventListener('change', () => {
        if (!editor.isEditable || typeof getPos !== 'function') {
          checkbox.checked = Boolean(node.attrs.checked);
          return;
        }
        const pos = getPos();
        if (typeof pos !== 'number') return;
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            checked: checkbox.checked,
          }),
        );
      });
      label.appendChild(checkbox);

      const content = document.createElement('div');
      content.className = 'word-task-content';
      li.append(label, content);

      return {
        dom: li,
        contentDOM: content,
        stopEvent: (event) => event.target === checkbox,
        update(updatedNode) {
          if (updatedNode.type.name !== 'taskItem') return false;
          node = updatedNode;
          const checked = Boolean(updatedNode.attrs.checked);
          checkbox.checked = checked;
          li.setAttribute('data-checked', checked ? 'true' : 'false');
          return true;
        },
      };
    };
  },
  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { $from, empty } = this.editor.state.selection;
        if (empty && $from.parent.type.name === 'paragraph' && $from.parent.content.size === 0) {
          for (let d = $from.depth; d > 0; d--) {
            if ($from.node(d).type.name === this.name) {
              return this.editor.commands.liftListItem(this.name);
            }
          }
        }
        return this.editor.commands.splitListItem(this.name, { checked: false });
      },
      'Shift-Tab': () => this.editor.commands.liftListItem(this.name),
      Tab: () => this.editor.commands.sinkListItem(this.name),
    };
  },
  addInputRules() {
    return [
      new InputRule({
        find: /^\s*\[([ xX])\]\s$/,
        handler: ({ state, range, match }) => {
          const checked = match[1].toLowerCase() === 'x';
          const { tr } = state;
          tr.delete(range.from, range.to);
          const taskListType = state.schema.nodes.taskList;
          const taskItemType = state.schema.nodes.taskItem;
          if (!taskListType || !taskItemType) return;
          const $from = tr.selection.$from;
          const blockRange = $from.blockRange();
          if (!blockRange) return;
          tr.wrap(blockRange, [{ type: taskListType }, { type: taskItemType, attrs: { checked } }]);
        },
      }),
    ];
  },
});

const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return {
      tone: {
        default: 'info',
        parseHTML: element => {
          const tone = element.getAttribute('data-tone');
          return ['info', 'tip', 'warning', 'danger'].includes(tone) ? tone : 'info';
        },
        renderHTML: attrs => ({ 'data-tone': attrs.tone || 'info' }),
      },
    };
  },
  parseHTML: () => [{ tag: 'div[data-callout]', priority: 60 }],
  renderHTML: ({ node, HTMLAttributes }) => [
    'div',
    {
      ...HTMLAttributes,
      'data-callout': '',
      'data-tone': node.attrs.tone || 'info',
      class: 'word-callout tone-' + (node.attrs.tone || 'info'),
    },
    0,
  ],
});

const MathInline = Node.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      latex: {
        default: '',
        parseHTML: element => element.getAttribute('data-latex') || '',
        renderHTML: attrs => ({ 'data-latex': attrs.latex || '' }),
      },
    };
  },
  parseHTML: () => [{ tag: 'span[data-math-inline]', priority: 80 }],
  renderHTML: ({ node }) => [
    'span',
    { 'data-math-inline': '', 'data-latex': node.attrs.latex || '', class: 'word-math-inline' },
    node.attrs.latex || '公式',
  ],
  addNodeView() {
    return ({ node }) => {
      const span = document.createElement('span');
      span.className = 'word-math-inline';
      span.setAttribute('data-math-inline', '');
      span.setAttribute('data-latex', node.attrs.latex || '');
      span.setAttribute('title', node.attrs.latex || '点击编辑行内公式');
      span.contentEditable = 'false';
      span.innerHTML = renderKatexHtml(node.attrs.latex, false);
      return {
        dom: span,
        update(updatedNode) {
          if (updatedNode.type.name !== 'mathInline') return false;
          span.setAttribute('data-latex', updatedNode.attrs.latex || '');
          span.setAttribute('title', updatedNode.attrs.latex || '点击编辑行内公式');
          span.innerHTML = renderKatexHtml(updatedNode.attrs.latex, false);
          return true;
        },
      };
    };
  },
});

const MathBlock = Node.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      latex: {
        default: '',
        parseHTML: element => element.getAttribute('data-latex') || '',
        renderHTML: attrs => ({ 'data-latex': attrs.latex || '' }),
      },
    };
  },
  parseHTML: () => [{ tag: 'div[data-math-block]', priority: 80 }],
  renderHTML: ({ node }) => [
    'div',
    { 'data-math-block': '', 'data-latex': node.attrs.latex || '', class: 'word-math-block' },
    node.attrs.latex || '公式',
  ],
  addNodeView() {
    return ({ node }) => {
      const div = document.createElement('div');
      div.className = 'word-math-block';
      div.setAttribute('data-math-block', '');
      div.setAttribute('data-latex', node.attrs.latex || '');
      div.setAttribute('title', node.attrs.latex || '点击编辑块级公式');
      div.contentEditable = 'false';
      div.innerHTML = renderKatexHtml(node.attrs.latex, true);
      return {
        dom: div,
        update(updatedNode) {
          if (updatedNode.type.name !== 'mathBlock') return false;
          div.setAttribute('data-latex', updatedNode.attrs.latex || '');
          div.setAttribute('title', updatedNode.attrs.latex || '点击编辑块级公式');
          div.innerHTML = renderKatexHtml(updatedNode.attrs.latex, true);
          return true;
        },
      };
    };
  },
});

const ParagraphLayout = Extension.create({
  name: 'paragraphLayout',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading'],
        attributes: {
          bookmark: { default: null, rendered: false },
          caption: { default: null, rendered: false },
          paragraphRevision: { default: null, renderHTML: attrs => attrs.paragraphRevision ? { 'data-word-paragraph-revision': '' } : {} },
          indent: {
            default: null,
            parseHTML: node => Number.parseFloat(node.style.textIndent) || null,
            renderHTML: attrs => [0, 1, 2, 3, 4].includes(attrs.indent) ? { style: 'text-indent: ' + attrs.indent + 'em' } : {},
          },
          lineSpacing: {
            default: null,
            parseHTML: node => Number(node.style.lineHeight) || null,
            renderHTML: attrs => [1, 1.15, 1.5, 2, 3].includes(attrs.lineSpacing) ? { style: 'line-height: ' + attrs.lineSpacing } : {},
          },
        },
      },
      {
        types: ['tableCell', 'tableHeader'],
        attributes: {
          backgroundColor: {
            default: null,
            parseHTML: node =>
              normalizeHexColor(node.getAttribute('data-bg') || node.style.backgroundColor || ''),
            renderHTML: attrs => {
              const color = normalizeHexColor(attrs.backgroundColor);
              return color
                ? { 'data-bg': color, style: 'background-color: ' + color }
                : {};
            },
          },
        },
      },
    ];
  },
});

const SafeImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: el => el.getAttribute('data-width') || el.style.width || null,
        renderHTML: attrs => (attrs.width && SAFE_WIDTH.test(attrs.width) ? { 'data-width': attrs.width } : {}),
      },
      align: {
        default: null,
        parseHTML: el => el.getAttribute('data-align') || null,
        renderHTML: attrs => (['left', 'center', 'right'].includes(attrs.align) ? { 'data-align': attrs.align } : {}),
      },
    };
  },
  renderHTML({ HTMLAttributes }) {
    const src = typeof HTMLAttributes.src === 'string' ? HTMLAttributes.src : '';
    const safe = /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(src) || src.startsWith('blob:');
    const styles = [];
    if (HTMLAttributes['data-width'] && SAFE_WIDTH.test(HTMLAttributes['data-width'])) {
      styles.push('width: ' + HTMLAttributes['data-width']);
    }
    if (HTMLAttributes['data-align'] === 'center') {
      styles.push('display: block', 'margin-left: auto', 'margin-right: auto');
    } else if (HTMLAttributes['data-align'] === 'right') {
      styles.push('display: block', 'margin-left: auto', 'margin-right: 0');
    } else if (HTMLAttributes['data-align'] === 'left') {
      styles.push('display: block', 'margin-left: 0', 'margin-right: auto');
    }
    const next = { ...HTMLAttributes, src: safe ? src : '' };
    if (styles.length) next.style = styles.join('; ');
    return ['img', next];
  },
});

export const wordExtensions = [
  StarterKit.configure({ link: { openOnClick: false } }),
  TextStyle, FontFamily, FontSize, Color, BackgroundColor,
  SafeImage.configure({ allowBase64: true }),
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  TableKit,
  PageBreak,
  Footnote,
  Endnote,
  WordBlock,
  WordReference,
  TaskList,
  TaskItem,
  Callout,
  MathInline,
  MathBlock,
  WordReviewMark('wordComment', 'data-word-comment'),
  WordReviewMark('wordIndex', 'data-word-index'),
  WordReviewMark('trackedInsertion', 'data-word-insertion'),
  WordReviewMark('trackedDeletion', 'data-word-deletion'),
  Mark.create({
    name: 'trackedFormat',
    inclusive: false,
    addAttributes() { return { id: { default: '' }, created: { default: 0 }, before: { default: [] } }; },
    renderHTML: () => ['span', { 'data-word-format': '' }, 0],
  }),
  verticalMark('superscript', 'sup', 'subscript'),
  verticalMark('subscript', 'sub', 'superscript'),
  ParagraphLayout,
];
