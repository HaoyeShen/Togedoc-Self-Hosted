import StarterKit from '@tiptap/starter-kit';
import { Extension, Mark, Node } from '@tiptap/core';
import Image from '@tiptap/extension-image';
import TextAlign from '@tiptap/extension-text-align';
import { TableKit } from '@tiptap/extension-table';
import { BackgroundColor, Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style';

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

const ParagraphLayout = Extension.create({
  name: 'paragraphLayout',
  addGlobalAttributes() {
    return [{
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
    }];
  },
});

export const wordExtensions = [
  StarterKit.configure({ link: { openOnClick: false } }),
  TextStyle, FontFamily, FontSize, Color, BackgroundColor,
  Image.configure({ allowBase64: true }),
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  TableKit,
  PageBreak,
  Footnote,
  Endnote,
  WordBlock,
  WordReference,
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
