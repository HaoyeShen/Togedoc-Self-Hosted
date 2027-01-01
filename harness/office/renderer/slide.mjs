import { contextActions } from './context-actions.mjs';
import { uuidv4 } from 'lib0/random';
import { embeddedImage, emptySlide, limits, slideLayouts, validColor } from '../model.mjs';
import { slideDimensions, slideTransitions, transitionOptions } from '../slide-model.mjs';
import { action, editDialog, el, field, iconAction, iconColor, iconSelect, imageField, toolGroup, toolPages } from './ui.mjs';
import { slideObjectEditor } from './slide-objects.mjs';
import { positionSlidePicture, slideColor, slideFurniture, slideShow, slideTransitionDialog } from './slide-show.mjs';
import { slideDesign, slideReview, slideViews } from './slide-tools.mjs';
import { agentTool } from './office-review.mjs';
import { screenRecorder } from './office-capture.mjs';

const STUDIO_THEMES = [
  ['#ffffff', '纯净白'],
  ['#eff6ff', '钴蓝浅雾'],
  ['#0f172a', '深空午夜'],
  ['#f8fafc', '浅岩灰'],
  ['#fef3c7', '暖琥珀'],
  ['#f5f3ff', '极光紫'],
];

export function slideEditor(host, file, save, toast, context) {
  let { slides } = file.content;
  let index = 0;
  let destroyed = false;
  const current = () => slides[index];
  const getDeck = () => file.content;
  let thumbnails = [];
  const tools = el('div', 'office-editor-toolbar');
  const work = el('div', 'slide-editor');
  const rail = el('nav', 'slide-list');
  rail.setAttribute('aria-label', '幻灯片列表');
  const main = el('div', 'slide-scroll');
  const preview = el('div', 'slide-canvas');
  const title = field('textarea', '幻灯片标题');
  title.placeholder = '点击输入标题';
  const body = field('textarea', '幻灯片正文');
  body.placeholder = '点击输入正文';
  const notes = field('textarea', '演讲备注');
  notes.placeholder = '添加演讲备注';
  notes.rows = 3;
  const noteLabel = el('label', 'slide-note-label', '演讲备注');
  noteLabel.append(notes);
  const picture = el('img', 'slide-picture');
  picture.alt = '';
  const counterPill = el('div', 'slide-counter-pill', '第 1 / 1 页');
  preview.append(title, body, picture);
  main.append(preview, counterPill, noteLabel);
  work.append(rail, main);
  host.append(tools, work);
  const layout = iconSelect('slide', '幻灯片版式', Object.entries(slideLayouts), 'cover');
  const theme = iconSelect('palette', '背景预设', [['', '背景预设'], ...STUDIO_THEMES], '');
  const color = iconColor('palette', '背景颜色', '#ffffff');
  const titleColor = iconColor('heading', '标题颜色', '#0f172a');
  const bodyColor = iconColor('text', '正文颜色', '#475569');
  let pendingImage;
  const image = imageField(src => {
    if (destroyed || !pendingImage || !slides.includes(pendingImage)) return;
    pendingImage.image = src;
    save();
    if (pendingImage === current()) renderSlide();
  }, toast);
  const add = iconAction('sheet-plus', '添加幻灯片', () => {
    if (slides.length >= limits.slides) return;
    const slide = emptySlide();
    slide.color = getDeck().master?.background || '#ffffff';
    slide.titleColor = '#0f172a';
    slide.bodyColor = '#475569';
    if (current().section) slide.section = current().section;
    slides.splice(index + 1, 0, slide);
    index++;
    save();
    renderSlide(true);
  });
  const duplicate = iconAction('copy', '复制幻灯片', () => {
    if (slides.length >= limits.slides) return;
    slides.splice(index + 1, 0, { ...structuredClone(current()), id: uuidv4() });
    index++;
    save();
    renderSlide(true);
  });
  const remove = iconAction('remove', '删除幻灯片', () => {
    if (slides.length < 2) return;
    editDialog(host, '删除当前幻灯片？', [], () => {
      if (slides.length < 2) return;
      const [removed] = slides.splice(index, 1);
      if (getDeck().show?.sequence) getDeck().show.sequence = getDeck().show.sequence.filter(id => id !== removed.id);
      index = Math.min(index, slides.length - 1);
      save();
      renderSlide(true);
    }, '删除');
  });
  function move(delta) {
    const next = index + delta;
    if (next < 0 || next >= slides.length) return;
    [slides[index], slides[next]] = [slides[next], slides[index]];
    index = next;
    save();
    renderSlide();
  }
  const up = iconAction('up', '上移幻灯片', () => move(-1));
  const down = iconAction('down', '下移幻灯片', () => move(1));
  const removeImage = iconAction('image-off', '移除图片', () => {
    delete current().image;
    save();
    renderSlide();
  });
  const imagePlacement = iconAction('layout', '图片位置与大小', () => {
    const slide = current();
    if (!slide.image) return;
    const fields = [
      ['imageX', '水平位置', 65, -100],
      ['imageY', '垂直位置', 23, -100],
      ['imageWidth', '图片宽度', 30, 1],
      ['imageHeight', '图片高度', 58, 1],
    ].map(([key, label, fallback, min]) => {
      const initial = String(slide[key] ?? fallback);
      const input = field('input', label, initial);
      input.type = 'number';
      input.min = String(min);
      input.max = '100';
      input.step = 'any';
      input.required = true;
      return [key, label + '（%）', input, initial];
    });
    editDialog(host, '图片位置与大小', fields.map(([, label, input]) => [label, input]), () => {
      for (const [key, , input, initial] of fields) {
        if (input.value === initial) continue;
        const val = Number(input.value);
        if (Number.isFinite(val)) slide[key] = Math.max(Number(input.min), Math.min(100, val));
      }
      save();
      renderSlide();
    });
  });
  const notesButton = iconAction('notes', '显示或隐藏演讲备注', () => {
    noteLabel.hidden = !noteLabel.hidden;
    notesButton.setAttribute('aria-pressed', String(!noteLabel.hidden));
  });
  notesButton.setAttribute('aria-pressed', 'true');
  const applyThemeAll = iconAction('copy', '将当前配色应用到全部页面', () => {
    const src = current();
    for (const s of slides) {
      s.color = src.color;
      s.titleColor = src.titleColor;
      s.bodyColor = src.bodyColor;
    }
    save();
    renderSlide();
    toast('已将当前配色应用到全部幻灯片。');
  });
  const show = slideShow(host, getDeck, () => index, save);
  const recording = screenRecorder(host, context, toast);
  show.onClose(recording.closeShow);
  const views = slideViews(work, preview, show);
  const editable = () => !getDeck().review?.locked;
  const objects = slideObjectEditor(host, preview, current, save, toast, () => views.state, editable, getDeck, context);
  function redraw() { save(); renderSlide(); }
  const design = slideDesign(host, getDeck, current, redraw);
  const review = slideReview(host, getDeck, current, position => { index = position; renderSlide(); }, redraw, toast, context);
  const transition = iconSelect('transition', '幻灯片切换效果', Object.entries(slideTransitions), 'none');
  const transitionAll = iconAction('copy', '将切换效果应用到所有幻灯片', () => {
    const options = transitionOptions(current());
    for (const slide of slides) {
      slide.transition = transition.input.value;
      slide.transitionOptions = { ...options };
    }
    save();
  });
  transition.input.addEventListener('change', () => {
    current().transition = transition.input.value;
    save();
  });
  const hideSlide = iconAction('eye-off', '隐藏或显示当前幻灯片', () => {
    current().hidden = !current().hidden;
    redraw();
  });
  const section = iconAction('outline', '编辑所属节', () => {
    const value = field('input', '节名称', current().section ?? '');
    value.maxLength = 70;
    const forward = field('input', '同时应用到后续页');
    forward.type = 'checkbox';
    editDialog(host, '幻灯片分节', [['节名称（空白清除）', value], ['应用到后续页', forward]], () => {
      const group = forward.checked ? slides.slice(index) : [current()];
      for (const slide of group) {
        if (value.value.trim()) slide.section = value.value.trim();
        else delete slide.section;
      }
      redraw();
    });
  });
  toolPages(tools, [
    ['开始与节', 'slide', toolGroup(add, duplicate, up, down, remove, section), toolGroup(notesButton, hideSlide)],
    ['设计与母版', 'palette', ...design.groups, toolGroup(layout.control, theme.control, color.control, applyThemeAll),
      toolGroup(titleColor.control, bodyColor.control)],
    ['插入与对象', 'shape', toolGroup(iconAction('image', '插入图片', () => { pendingImage = current(); image.click(); }), imagePlacement, removeImage, image),
      objects.basic, objects.insert, objects.artwork],
    ['动画', 'animation', objects.animation],
    ['切换', 'transition', toolGroup(transition.control, iconAction('layout', '切换选项', () => slideTransitionDialog(host, current(), save, show)),
      transitionAll, iconAction('play', '预览切换与动画', () => show.launch('current', 'preview')))],
    ['放映', 'play', ...show.controls, toolGroup(agentTool('notes', 'Agent 生成讲稿', '请为每页幻灯片撰写可直接使用的演讲备注。', context),
      ...(navigator.mediaDevices?.getDisplayMedia && window.MediaRecorder ? [iconAction('play', '屏幕录制', () => void recording.record()),
      iconAction('play', '录制幻灯片放映', () => void recording.record(() => show.launch('start')))] : []))],
    ['审阅', 'rule', ...review.groups],
    ['视图与排列', 'outline', ...views.groups, objects.arrange, objects.formatting],
    ['Agent 设计', 'palette', toolGroup(
      agentTool('slide', 'Agent 生成封面', '请为这份演示设计一个有明确主题、标题和副标题的封面，并更新第一页。', context),
      agentTool('palette', 'Agent 美化当前页', '请优化当前页的标题、正文层次与配色，并应用到当前幻灯片。', context))],
  ]);
  function blockEditing(event) {
    if (!getDeck().review?.locked) return;
    const page = event.target.closest('.office-tool-page');
    if (!page || ['放映', '审阅'].includes(page.dataset.toolSection)) return;
    if (page.dataset.toolSection === '视图与排列' && !objects.arrange.contains(event.target) &&
        !objects.formatting.contains(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== 'input') toast('演示文稿已定稿，可在审阅页解除定稿。');
  }
  for (const event of ['click', 'input', 'change']) tools.addEventListener(event, blockEditing, true);

  function renderList() {
    const children = [];
    thumbnails = slides.map((slide, position) => {
      if (slide.section && slide.section !== slides[position - 1]?.section) children.push(el('div', 'slide-section', slide.section));
      const item = action('', () => {
        index = position;
        views.showNormal();
        renderSlide();
      }, 'slide-thumb');
      item.dataset.slideId = slide.id;
      contextActions(item, () => {
        const locked = getDeck().review?.locked;
        const pick = fn => () => {
          if (getDeck().review?.locked || !item.isConnected || !slides.includes(slide)) return;
          index = slides.indexOf(slide);
          views.showNormal();
          renderSlide();
          fn();
        };
        return {
          addSlide: !locked && slides.length < limits.slides ? pick(() => add.click()) : null,
          duplicateSlide: !locked && slides.length < limits.slides ? pick(() => duplicate.click()) : null,
          moveUp: !locked && position > 0 ? pick(() => move(-1)) : null,
          moveDown: !locked && position + 1 < slides.length ? pick(() => move(1)) : null,
          removeSlide: !locked && slides.length > 1 ? pick(() => remove.click()) : null,
        };
      });
      item.classList.toggle('slide-thumb-hidden', Boolean(slide.hidden));
      item.setAttribute('aria-label', '第 ' + (position + 1) + ' 页' + (slide.title ? ' ' + slide.title : ''));
      item.setAttribute('aria-pressed', String(index === position));
      const thumb = el('span', 'slide-mini', slide.title || '未命名页');
      thumb.style.backgroundColor = slideColor(slide, getDeck());
      item.append(el('span', 'slide-number', position + 1), thumb);
      children.push(item);
      return item;
    });
    rail.replaceChildren(...children);
  }

  function renderSlide(focus = false) {
    const slide = current();
    title.value = slide.title;
    body.value = slide.subtitle;
    notes.value = slide.notes ?? '';
    preview.dataset.layout = slide.layout;
    preview.classList.toggle('has-picture', Boolean(slide.image));
    const deck = getDeck();
    for (const input of [title, body, notes]) input.readOnly = !!deck.review?.locked;
    const dimensions = slideDimensions(deck);
    preview.style.setProperty('--slide-ratio', dimensions.width / dimensions.height);
    preview.style.backgroundColor = slideColor(slide, deck);
    slideFurniture(preview, deck, index, slides.length);
    counterPill.textContent = `第 ${index + 1} / ${slides.length} 页${slide.section ? ' · ' + slide.section : ''}`;
    color.sync(validColor(slide.color, '#ffffff'));
    titleColor.sync(validColor(slide.titleColor, '#0f172a'));
    bodyColor.sync(validColor(slide.bodyColor, '#475569'));
    title.style.color = titleColor.input.value;
    body.style.color = bodyColor.input.value;
    layout.input.value = slide.layout;
    transition.input.value = slide.transition ?? 'none';
    const presetColors = STUDIO_THEMES.map(([c]) => c);
    theme.input.value = presetColors.includes(slide.color) ? slide.color : '';
    const safeImg = embeddedImage(slide.image) ? slide.image : '';
    picture.hidden = removeImage.hidden = imagePlacement.hidden = !safeImg;
    if (safeImg) {
      picture.src = safeImg;
      picture.alt = '幻灯片插图';
      positionSlidePicture(picture, slide);
    } else picture.removeAttribute('src');
    add.disabled = duplicate.disabled = slides.length >= limits.slides;
    remove.disabled = slides.length < 2;
    hideSlide.setAttribute('aria-pressed', String(Boolean(slide.hidden)));
    up.disabled = index === 0;
    down.disabled = index >= slides.length - 1;
    objects.refresh();
    design.refresh();
    review.refresh();
    renderList();
    if (focus) title.focus();
  }

  title.addEventListener('input', () => {
    current().title = title.value;
    save();
    const active = thumbnails[index];
    active.lastChild.textContent = title.value || '未命名页';
    active.setAttribute('aria-label', '第 ' + (index + 1) + ' 页' + (title.value ? ' ' + title.value : ''));
  });
  body.addEventListener('input', () => { current().subtitle = body.value; save(); });
  notes.addEventListener('input', () => { current().notes = notes.value; save(); });
  layout.input.addEventListener('change', () => { current().layout = layout.input.value; save(); renderSlide(); });
  color.input.addEventListener('input', () => {
    current().color = color.input.value;
    preview.style.backgroundColor = color.input.value;
    thumbnails[index].lastChild.style.backgroundColor = color.input.value;
    save();
  });
  color.input.addEventListener('change', () => {
    const presetColors = STUDIO_THEMES.map(([c]) => c);
    theme.input.value = presetColors.includes(color.input.value) ? color.input.value : '';
  });
  theme.input.addEventListener('change', () => {
    if (!theme.input.value) return;
    current().color = theme.input.value;
    if (theme.input.value === '#0f172a') {
      current().titleColor = '#f8fafc';
      current().bodyColor = '#cbd5e1';
    } else {
      current().titleColor = '#0f172a';
      current().bodyColor = '#475569';
    }
    save();
    renderSlide();
  });
  for (const [picker, key, input] of [[titleColor, 'titleColor', title], [bodyColor, 'bodyColor', body]]) {
    picker.input.addEventListener('input', () => {
      current()[key] = picker.input.value;
      input.style.color = picker.input.value;
      save();
    });
  }
  renderSlide();
  return {
    destroy() { destroyed = true; recording.destroy(); show.close(); },
    refresh(focus) {
      const previous = current()?.id;
      slides = file.content.slides;
      const target = slides.findIndex(slide => slide.id === (focus?.slide ?? previous));
      index = target < 0 ? Math.min(index, slides.length - 1) : target;
      renderSlide();
      thumbnails[index]?.scrollIntoView({ block: 'nearest' });
    },
  };
}
