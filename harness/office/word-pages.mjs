import { validColor } from './model.mjs';

export const wordPaperSizes = {
  A4: { label: 'A4', width: 11906, height: 16838 },
  A5: { label: 'A5', width: 8391, height: 11906 },
  Letter: { label: 'Letter', width: 12240, height: 15840 },
  Legal: { label: 'Legal', width: 12240, height: 20160 },
  A3: { label: 'A3', width: 16838, height: 23811 },
  B5: { label: 'B5', width: 9978, height: 14173 },
};

const margin = value => {
  const mm = Number(value ?? 25.4);
  return Number.isFinite(mm) && mm >= 8 && mm <= 50 ? mm : 25.4;
};
const text = value => typeof value === 'string' ? value.slice(0, 250) : '';
export const wordThemes = {
  default: { label: '默认', font: 'Microsoft YaHei', heading: '#304d3c', ink: '#2f3830' },
  sage: { label: '鼠尾草', font: 'PingFang SC', heading: '#2f633e', ink: '#243c2c' },
  blue: { label: '商务蓝', font: 'Microsoft YaHei', heading: '#204a82', ink: '#273d53' },
  ink: { label: '墨色', font: 'SimSun', heading: '#26252c', ink: '#403b3f' },
  paper: { label: '暖杏', font: 'SimSun', heading: '#874623', ink: '#573e29' },
};
export const wordNoteRules = { default: '短分隔线', full: '通栏分隔线', hidden: '隐藏分隔线' };

export function wordPageSettings(value) {
  return {
    size: Object.hasOwn(wordPaperSizes, value?.size) ? value.size : 'A4',
    orientation: value?.orientation === 'landscape' ? 'landscape' : 'portrait',
    top: margin(value?.top), bottom: margin(value?.bottom), left: margin(value?.left), right: margin(value?.right),
    columns: [1, 2, 3].includes(value?.columns) ? value.columns : 1,
    header: text(value?.header), footer: text(value?.footer), pageNumbers: value?.pageNumbers === true,
    firstDifferent: value?.firstDifferent === true,
    firstHeader: text(value?.firstHeader), firstFooter: text(value?.firstFooter),
    evenDifferent: value?.evenDifferent === true,
    evenHeader: text(value?.evenHeader), evenFooter: text(value?.evenFooter),
    restartPageNumbers: value?.restartPageNumbers === true,
    gutter: Math.min(35, Math.max(0, Number(value?.gutter) || 0)),
    vertical: value?.vertical === true,
    border: validColor(value?.border, ''),
    background: validColor(value?.background, ''),
    watermark: text(value?.watermark).slice(0, 80),
    manuscript: value?.manuscript === true,
    lineNumbers: value?.lineNumbers === true,
    pageNumberStart: Math.min(9999, Math.max(1, Number(value?.pageNumberStart) || 1)),
    theme: Object.hasOwn(wordThemes, value?.theme) ? value.theme : 'default',
    footnoteRule: Object.hasOwn(wordNoteRules, value?.footnoteRule) ? value.footnoteRule : 'default',
    endnoteRule: Object.hasOwn(wordNoteRules, value?.endnoteRule) ? value.endnoteRule : 'default',
  };
}

export const isSectionBreak = block => block.type === 'wordBlock' && block.attrs?.kind === 'section';
export const sectionModes = ['nextPage', 'continuous', 'oddPage', 'evenPage'];

export function wordSections(content) {
  const first = wordPageSettings(content.pageSettings);
  const sections = [{ blocks: [], settings: first, revision: content.pageSettingsRevision }];
  for (const block of content.content ?? []) {
    if (!isSectionBreak(block)) {
      sections.at(-1).blocks.push(block);
      continue;
    }
    sections.push({ blocks: [], mode: sectionModes.includes(block.attrs.mode) ? block.attrs.mode : 'nextPage',
      revision: block.attrs.sectionRevision, settings: wordPageSettings({ ...first, ...block.attrs.settings }) });
  }
  return sections;
}
