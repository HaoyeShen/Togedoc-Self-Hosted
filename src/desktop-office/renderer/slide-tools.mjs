import { uuidv4 } from 'lib0/random';
import { validColor } from '../model.mjs';
import { slideDimensions, slideFonts, slidePresets, slideSizes } from '../slide-model.mjs';
import { agentTool, compareFile, conversionTools, readAloud } from './office-review.mjs';
import { numberField } from './slide-show.mjs';
import { handoutLayouts, pageMaster } from '../slide-masters.mjs';
import { action, editDialog, el, field, iconAction, iconSelect, selectField, toolGroup } from './ui.mjs';

export function slideDesign(host, getDeck, current, redraw) {
  const theme = iconSelect('palette', '演示主题', [['', '选择主题'], ...Object.entries(slidePresets).map(([key, value]) => [key, value[0]])], '');
  const themes = scope => {
    const preset = slidePresets[theme.input.value];
    if (!preset) return;
    const deck = getDeck();
    const [, color, titleColor, bodyColor, accent] = preset;
    for (const slide of scope === 'all' ? deck.slides : [current()]) Object.assign(slide, { color, titleColor, bodyColor, theme: theme.input.value });
    if (scope === 'all') deck.master = { ...deck.master, accent, band: true, background: color };
    redraw();
  };
  theme.input.addEventListener('change', () => themes('page'));
  function size() {
    const deck = getDeck();
    const old = slideDimensions(deck);
    const choice = selectField('幻灯片大小', Object.entries(slideSizes), old.size);
    const width = numberField('幻灯片宽度英寸', old.width.toFixed(2), 3, 30, .01);
    const height = numberField('幻灯片高度英寸', old.height.toFixed(2), 3, 30, .01);
    function update() {
      const custom = choice.value === 'custom';
      width.disabled = height.disabled = !custom;
      if (!custom) {
        const dims = slideDimensions({ size: choice.value });
        width.value = dims.width.toFixed(2);
        height.value = dims.height.toFixed(2);
      }
    }
    choice.addEventListener('change', update);
    update();
    editDialog(host, '幻灯片大小', [['尺寸', choice], ['宽度（英寸）', width], ['高度（英寸）', height]], () => {
      Object.assign(deck, slideDimensions({ size: choice.value, width: width.valueAsNumber, height: height.valueAsNumber }));
      redraw();
    });
  }
  function master() {
    const deck = getDeck(), previous = deck.master ?? {};
    const name = field('input', '母版名称', previous.name ?? '默认母版');
    const font = selectField('统一字体', slideFonts.map(font => [font, font]), previous.font ?? slideFonts[0]);
    const fill = field('input', '母版背景'); fill.type = 'color'; fill.value = validColor(previous.background);
    const accent = field('input', '母版强调色'); accent.type = 'color'; accent.value = validColor(previous.accent, '#5788dd');
    const header = field('input', '幻灯片页眉', previous.header ?? '');
    const footer = field('input', '幻灯片页脚', previous.footer ?? '');
    for (const input of [header, footer, name]) input.maxLength = 100;
    const band = field('input', '显示主题色条'); band.type = 'checkbox'; band.checked = Boolean(previous.band);
    const numbers = field('input', '显示幻灯片页码'); numbers.type = 'checkbox'; numbers.checked = previous.pageNumbers === true;
    const applyBackground = field('input', '将母版背景应用到所有页'); applyBackground.type = 'checkbox'; applyBackground.checked = false;
    editDialog(host, '幻灯片母版与页眉页脚', [['母版名称', name], ['统一字体', font], ['背景', fill], ['主题色', accent], ['顶部色条', band],
      ['页眉', header], ['页脚', footer], ['显示页码', numbers], ['应用母版背景到所有页', applyBackground]], () => {
      deck.master = { name: name.value, font: font.value, background: fill.value, accent: accent.value, header: header.value,
        footer: footer.value, band: band.checked, pageNumbers: numbers.checked };
      if (applyBackground.checked) for (const slide of deck.slides) slide.color = fill.value;
      redraw();
    });
  }
  function paperMaster(kind) {
    const deck = getDeck(), notes = kind === 'notes';
    const key = notes ? 'notesMaster' : 'handoutMaster';
    const previous = pageMaster(deck[key], kind);
    const header = field('input', '印刷页眉', previous.header), footer = field('input', '印刷页脚', previous.footer);
    const date = field('input', '印刷日期', previous.date), size = numberField('母版字体磅数', previous.fontSize, 8, 34, .5);
    const ink = field('input', '印刷文字颜色'); ink.type = 'color'; ink.value = previous.ink;
    const background = field('input', '母版页面底色'); background.type = 'color'; background.value = previous.background;
    const numbering = field('input', '印刷页码'); numbering.type = 'checkbox'; numbering.checked = previous.pageNumbers;
    const count = notes ? numberField('幻灯片缩略图宽度', previous.slideSize, 35, 90) :
      selectField('每张讲义的幻灯片数', Object.entries(handoutLayouts), String(previous.count));
    const heading = notes ? '备注母版' : '讲义母版';
    const { buttons } = editDialog(host, heading, [['页眉', header], ['页脚', footer], ['日期或期次', date],
      [notes ? '幻灯片宽度 %' : '每张讲义的幻灯片数', count], ['字号', size], ['字色', ink], ['纸色', background], ['页码', numbering]], () => {
      deck[key] = values();
      redraw();
    });
    function values() {
      return pageMaster({ header: header.value, footer: footer.value, date: date.value, fontSize: size.valueAsNumber,
        ink: ink.value, background: background.value, pageNumbers: numbering.checked,
        ...(notes ? { slideSize: Number(count.value) } : { count: Number(count.value) }) }, kind);
    }
    buttons.prepend(action('预览版式', () => {
      const data = values();
      const { dialog } = editDialog(host, heading + '预览', [], () => {}, '关闭预览');
      const paper = el('div', 'slide-print-sheet');
      paper.style.background = data.background;
      paper.style.color = data.ink;
      paper.style.fontSize = data.fontSize + 'pt';
      const masthead = el('div', 'slide-print-header');
      masthead.append(el('span', '', data.header), el('span', '', data.date));
      paper.append(masthead);
      const pages = notes ? [current()] : deck.slides.filter(slide => !slide.hidden).slice(0, data.count);
      const thumbnails = el('div', 'slide-print-thumbs');
      thumbnails.style.gridTemplateColumns = 'repeat(' + (notes || data.count < 4 ? 1 : data.count === 9 ? 3 : 2) + ',minmax(0,1fr))';
      for (const slide of pages) {
        const thumb = el('div', 'slide-print-thumb');
        thumb.style.background = validColor(slide.color);
        thumb.append(el('strong', '', slide.title), el('div', '', slide.subtitle));
        if (notes) thumb.style.width = data.slideSize + '%';
        thumbnails.append(thumb);
        if (!notes && data.count === 3) thumb.classList.add('slide-print-lined');
      }
      paper.append(thumbnails);
      if (notes) paper.append(el('p', 'slide-print-notes', current().notes || '此页暂无演讲备注'));
      paper.append(el('p', 'slide-print-footer', [data.footer, data.pageNumbers ? '1' : ''].filter(Boolean).join('　')));
      dialog.querySelector('h3').after(paper);
    }));
  }
  return { refresh() { theme.input.value = current().theme ?? ''; }, groups: [
    toolGroup(theme.control, iconAction('theme-all', '将主题应用到全部幻灯片', () => themes('all'))),
    toolGroup(iconAction('slide-master', '编辑母版、统一字体与页眉页脚', master), iconAction('slide-size', '幻灯片大小', size)),
    toolGroup(iconAction('notes-master', '编辑备注母版', () => paperMaster('notes')), iconAction('handout', '编辑讲义母版', () => paperMaster('handout'))),
  ] };
}

const visibleText = deck => deck.slides.map(slide =>
  [slide.title, slide.subtitle, slide.notes, ...(slide.objects ?? []).flatMap(object =>
    [object.text, object.rows?.map(row => row.join(' · ')).join('\n'), object.name].filter(Boolean))].filter(Boolean).join('\n'));

export function slideReview(host, getDeck, current, go, redraw, toast, context) {
  const locked = () => getDeck().review?.locked === true;
  const lock = iconAction('lock', '限制编辑或解除演示定稿', () => {
    if (locked()) { getDeck().review.locked = false; redraw(); }
    else editDialog(host, '演示文稿定稿', [], () => { getDeck().review = { locked: true }; redraw(); }, '设为只读');
  });
  const proof = iconAction('spell-check', '切换拼写检查', () => {
    const active = proof.getAttribute('aria-pressed') !== 'true';
    proof.setAttribute('aria-pressed', String(active));
    for (const input of host.querySelectorAll('.slide-editor textarea')) input.spellcheck = active;
  });
  function find() {
    const query = field('input', '查找文字');
    const replace = field('input', '替换文字');
    const { dialog, status, buttons } = editDialog(host, '查找与替换幻灯片', [['查找', query], ['替换为', replace]], () => {
      if (locked()) return '演示文稿已定稿，请解除定稿后再替换。';
      if (!query.value) return '请输入查找内容。';
      let count = 0;
      for (const slide of getDeck().slides) {
        for (const [object, keys] of [[slide, ['title', 'subtitle', 'notes']], ...(slide.objects ?? []).map(item => [item, ['text']])]) {
          for (const key of keys) {
            if (typeof object[key] !== 'string' || !object[key].includes(query.value)) continue;
            const parts = object[key].split(query.value);
            count += parts.length - 1;
            object[key] = parts.join(replace.value);
          }
        }
      }
      if (!count) return '未找到匹配内容。';
      redraw();
      toast('已替换 ' + count + ' 处。');
    }, '全部替换');
    buttons.prepend(action('定位下一页', () => {
      const slides = getDeck().slides;
      const selected = slides.indexOf(current());
      const targets = visibleText(getDeck());
      const index = Array.from({ length: slides.length }, (_, n) => (selected + n + 1) % slides.length)
        .find(position => query.value && targets[position].includes(query.value));
      if (index === undefined) { status.textContent = '未找到匹配内容。'; return; }
      dialog.close(); go(index);
    }));
  }
  function comments() {
    const slide = current();
    const note = field('textarea', '批注内容');
    note.maxLength = 1600;
    const { dialog, form, status } = editDialog(host, '当前页批注', [['新批注', note]], () => {
      if (locked()) return '演示文稿已定稿，请解除定稿后再添加批注。';
      if (!note.value.trim()) return '请填写批注。';
      (slide.comments ??= []).push({ id: uuidv4(), text: note.value.trim(), created: Date.now() });
      redraw();
    }, '插入批注');
    const list = el('div', 'office-versions');
    function render() {
      list.replaceChildren(...(slide.comments ?? []).map(comment => {
        const item = el('div', 'office-version-row');
        const text = el('div', 'slide-comment-text', comment.text);
        item.append(text, iconAction('remove', '删除这条批注', () => {
          if (locked()) return toast('请先解除定稿。');
          slide.comments = slide.comments.filter(entry => entry.id !== comment.id);
          redraw();
          render();
        }));
        return item;
      }));
    }
    render();
    form.insertBefore(list, status);
  }
  function convert(converter) {
    if (locked()) return toast('请先解除定稿。');
    const slide = current();
    for (const [object, keys] of [[slide, ['title', 'subtitle', 'notes']], ...(slide.objects ?? []).map(item => [item, ['text']])]) {
      for (const key of keys) if (typeof object[key] === 'string') object[key] = converter(object[key]);
    }
    redraw();
  }
  return { refresh() { lock.setAttribute('aria-pressed', String(locked())); }, groups: [
    toolGroup(iconAction('replace', '查找与替换幻灯片', find), proof,
      ...compareFile(host, context, '演示文稿比对', () => visibleText(getDeck()), visibleText, '.pptx', toast),
      iconAction('read-aloud', '朗读当前幻灯片', () => readAloud([current().title, current().subtitle, current().notes].filter(Boolean).join('。'), toast)),
      iconAction('comment', '插入、查看或删除批注', comments)),
    toolGroup(agentTool('proofread', 'Agent 校对演示文稿', '请校对这份演示文稿的文字，列出错别字和语病。', context),
      agentTool('translate', 'Agent 翻译演示文稿', '请先确认目标语言，再逐页翻译这份演示文稿。', context)),
    toolGroup(...conversionTools(convert), lock, ...(context?.encrypt ? [iconAction('file-lock', '导出加密演示文稿', () => context.encrypt())] : [])),
  ] };
}

export function slideViews(work, preview, show) {
  const state = { view: 'normal', zoom: 100 };
  const mode = iconSelect('view-mode', '幻灯片视图', [['normal', '普通视图'], ['sorter', '幻灯片浏览'], ['notes', '备注页'], ['reading', '阅读视图']], 'normal');
  function setMode(value) {
    if (value === 'reading') { show.launch('current', 'reading'); mode.input.value = state.view; return; }
    state.view = value;
    work.dataset.view = value;
  }
  mode.input.addEventListener('change', () => setMode(mode.input.value));
  const zoom = iconSelect('zoom', '幻灯片显示比例', [[50,'50%'],[75,'75%'],[100,'100%'],[125,'125%'],[150,'150%'],[200,'200%']], '100');
  function scale(value) {
    state.zoom = Number(value);
    preview.style.setProperty('--slide-zoom', state.zoom / 100);
    preview.closest('.slide-scroll').classList.toggle('slide-enlarged', state.zoom > 100);
  }
  zoom.input.addEventListener('change', () => scale(zoom.input.value));
  const switches = [['grid', '显示网格线', 'grid-lines'], ['guides', '显示参考线', 'guides'], ['ruler', '显示标尺', 'ruler'], ['snap', '对象对齐网格', 'snap']]
    .map(([key, label, icon]) => {
      const button = iconAction(icon, label, () => {
        state[key] = !state[key];
        button.setAttribute('aria-pressed', String(state[key]));
        preview.classList.toggle('slide-' + key, state[key]);
      });
      button.setAttribute('aria-pressed', 'false');
      return button;
    });
  return { state, showNormal() { if (state.view === 'sorter') { mode.input.value = 'normal'; setMode('normal'); } }, groups: [
    toolGroup(mode.control, zoom.control, iconAction('fit', '适应窗口大小', () => { zoom.input.value = '100'; scale(100); })),
    toolGroup(...switches),
  ] };
}
