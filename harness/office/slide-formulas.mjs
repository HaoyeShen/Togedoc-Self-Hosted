import katex from 'katex';
import { XMLParser } from 'fast-xml-parser';

export const formulaPresets = {
  fraction: ['分式', '\\frac{a+b}{c}'],
  quadratic: ['求根公式', 'x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}'],
  sum: ['求和', '\\sum_{i=1}^{n}i=\\frac{n(n+1)}{2}'],
  integral: ['定积分', '\\int_a^b f(x)\\,dx'],
  matrix: ['矩阵', '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}'],
  limit: ['极限', '\\lim_{x\\to0}\\frac{\\sin x}{x}=1'],
};

const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, parseTagValue: false, trimValues: false });
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
const tag = (name, content) => '<m:' + name + '>' + content + '</m:' + name + '>';

export function renderFormula(latex) {
  if (typeof latex !== 'string' || !latex.trim() || latex.length > 1800) throw Error('请输入不超过 1800 个字符的 LaTeX 公式。');
  return katex.renderToString(latex, { output: 'mathml', displayMode: true, throwOnError: true, trust: false, maxExpand: 500, maxSize: 24 });
}

export function formulaOmml(latex, host = 'slide') {
  const run = host === 'word'
    ? '<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr>'
    : '<a:rPr><a:latin typeface="Cambria Math"/></a:rPr>';
  const math = parser.parse(renderFormula(latex));
  const convert = nodes => (nodes ?? []).map(convertNode).join('');
  function convertNode(part) {
    const name = Object.keys(part).find(name => name !== ':@');
    const children = part[name];
    const attrs = part[':@'] ?? {};
    const operand = (name, position) => tag(name, children[position] ? convertNode(children[position]) : '');
    if (['annotation','annotation-xml','mspace'].includes(name)) return '';
    if (name === '#text') return tag('r', run + tag('t', escape(children)));
    if (name === 'mfrac') return tag('f', operand('num', 0) + operand('den', 1));
    if (name === 'msqrt' || name === 'mroot') return tag('rad',
      (name === 'msqrt' ? tag('radPr', '<m:degHide m:val="1"/>') + tag('deg', '') : operand('deg', 1)) +
      (name === 'msqrt' ? tag('e', convert(children)) : operand('e', 0)));
    if (name === 'msup' || name === 'msub') {
      const kind = name === 'msup' ? 'sup' : 'sub';
      return tag(name === 'msup' ? 'sSup' : 'sSub', operand('e', 0) + operand(kind, 1));
    }
    if (name === 'msubsup') return tag('sSubSup', operand('e', 0) + operand('sub', 1) + operand('sup', 2));
    if (name === 'munder' || name === 'mover') return name === 'mover' && attrs['@_accent'] === 'true' ?
      tag('acc', tag('accPr', '<m:chr m:val="' + escape(children[1]?.mo?.[0]?.['#text'] ?? '̂') + '"/>') + operand('e', 0)) :
      tag(name === 'munder' ? 'limLow' : 'limUpp', operand('e', 0) + operand('lim', 1));
    if (name === 'munderover') return tag('limUpp', tag('e', tag('limLow', operand('e', 0) + operand('lim', 1))) + operand('lim', 2));
    if (name === 'mtable') return tag('m', convert(children));
    if (name === 'mtr') return tag('mr', convert(children));
    if (name === 'mtd') return tag('e', convert(children));
    return convert(children);
  }
  return tag('oMath', convert(math));
}
