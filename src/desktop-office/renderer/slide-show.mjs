import { embeddedImage, validColor } from '../model.mjs';
import { morphModes, slideImageFrame, slideDimensions, slideDirections, transitionOptions } from '../slide-model.mjs';
import { action, editDialog, el, field, iconAction, selectField, toolGroup } from './ui.mjs';
import { animateSlideObjects, renderSlideObjects } from './slide-objects.mjs';

function reveal(effect, direction) {
  const shift = { left: ['-18%', '0'], right: ['18%', '0'], up: ['0', '18%'], down: ['0', '-18%'] }[direction];
  const edge = { left: '0 100% 0 0', right: '0 0 0 100%', up: '100% 0 0 0', down: '0 0 100% 0' }[direction];
  const shrink = { left: '0 0 0 100%', right: '0 100% 0 0', up: '0 0 100% 0', down: '100% 0 0 0' }[direction];
  const clips = start => [{ clipPath: start }, { clipPath: 'inset(0)' }];
  const blinds = Array.from({ length: 8 }, (_, index) => [index * 12.5, index * 12.5 + 1]).map(([a,b]) => `0% ${a}%, 100% ${a}%, 100% ${b}%, 0% ${b}%`).join(', ');
  const open = Array.from({ length: 8 }, (_, index) => [index * 12.5, (index + 1) * 12.5]).map(([a,b]) => `0% ${a}%, 100% ${a}%, 100% ${b}%, 0% ${b}%`).join(', ');
  const shapes = {
    fade: [{ opacity: 0 }, { opacity: 1 }],
    push: [{ translate: shift.join(' '), opacity: 0 }, { translate: '0 0', opacity: 1 }],
    wipe: clips('inset(' + edge + ')'), pull: clips('inset(' + shrink + ')'),
    circle: [{ clipPath: 'circle(0%)' }, { clipPath: 'circle(72%)' }],
    dissolve: [{ opacity: 0, filter: 'blur(5px)' }, { opacity: 1, filter: 'blur(0px)' }],
    newsflash: [{ scale: '.08', rotate: '-230deg', opacity: 0 }, { scale: '1', rotate: '0deg', opacity: 1 }],
    wheel: [{ clipPath: 'polygon(50% 50%,50% 0,51% 0,51% 0,51% 0,51% 0,51% 0)' },
      { clipPath: 'polygon(50% 50%,50% 0,100% 0,100% 100%,0 100%,0 0,50% 0)' }],
    blinds: [{ clipPath: 'polygon(evenodd, ' + blinds + ')' }, { clipPath: 'polygon(evenodd, ' + open + ')' }],
    comb: [{ filter: 'blur(2px)', translate: '0 -10%', opacity: .15 }, { filter: 'none', translate: '0 0', opacity: 1 }],
    split: clips(direction === 'up' || direction === 'down' ? 'inset(50% 0)' : 'inset(0 50%)'),
  };
  return shapes[effect];
}

export const slideColor = (slide, deck) => validColor(slide.color, validColor(deck.master?.background));

export function slideFurniture(canvas, deck, position, total) {
  let layer = canvas.querySelector('.slide-master-layer');
  if (!layer) {
    layer = el('div', 'slide-master-layer');
    canvas.prepend(layer);
  }
  layer.replaceChildren();
  const master = deck.master;
  canvas.style.setProperty('--slide-font', master?.font ?? 'Microsoft YaHei');
  if (!master) return;
  if (master.band) {
    const band = el('div', 'slide-master-band');
    band.style.background = validColor(master.accent, '#5788dd');
    layer.append(band);
  }
  if (master.header) layer.append(el('span', 'slide-master-header', master.header));
  if (master.footer) layer.append(el('span', 'slide-master-footer', master.footer));
  if (master.pageNumbers) layer.append(el('span', 'slide-master-number', (position + 1) + ' / ' + total));
}

export function positionSlidePicture(picture, slide) {
  const frame = slideImageFrame(slide);
  Object.assign(picture.style, {
    left:frame.imageX+'%', top:frame.imageY+'%', right:'auto',
    width:frame.imageWidth+'%', height:frame.imageHeight+'%', objectFit:'contain',
  });
}

export function projectionSurface() {
  const canvas = el('div', 'slide-projection-canvas');
  canvas.tabIndex = 0;
  const title = el('h2'), body = el('p'), picture = el('img');
  picture.alt = '';
  const layer = el('div', 'slide-object-layer');
  canvas.append(title, body, picture, layer);
  function paint(slide, deck, page, total, previous) {
    const dimensions = slideDimensions(deck);
    canvas.style.setProperty('--slide-ratio', dimensions.width / dimensions.height);
    canvas.style.backgroundColor = slideColor(slide, deck);
    canvas.dataset.layout = slide.layout;
    title.textContent = slide.title;
    title.setAttribute('aria-label', slide.title || '');
    body.textContent = slide.subtitle;
    title.style.color = validColor(slide.titleColor, '#0f172a');
    body.style.color = validColor(slide.bodyColor, '#334155');
    const safeImg = embeddedImage(slide.image) ? slide.image : '';
    picture.hidden = !safeImg;
    canvas.classList.toggle('has-picture', Boolean(safeImg));
    if (safeImg) {
      picture.src = safeImg;
      positionSlidePicture(picture,slide);
    }
    else picture.removeAttribute('src');
    slideFurniture(canvas, deck, page, total);
    renderSlideObjects(layer, slide);
    const settings = transitionOptions(slide);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const frames = reduced ? null : reveal(slide.transition, settings.direction);
    for (const motion of canvas.getAnimations()) motion.cancel();
    if (frames) canvas.animate(frames, { duration: settings.duration, easing: 'ease-out' });
    if (!reduced && slide.transition === 'morph') morphObjects(layer, slide, previous, settings, [title, body]);
    return animateSlideObjects(layer, slide, frames || slide.transition === 'morph' ? settings.duration : 0, reduced);
  }
  return { canvas, layer, paint };
}

function morphObjects(layer, slide, previous, { duration, morph }, textFields) {
  const earlier = new Map((previous?.objects ?? []).map(item => [item.id, item]));
  const motion = { duration, easing: 'ease-in-out' };
  for (const [index, object] of (slide.objects ?? []).entries()) {
    const node = layer.children[index];
    const prior = earlier.get(object.id);
    if (!prior || prior.type !== object.type) {
      node.animate([{ opacity: 0 }, { opacity: 1 }], motion);
      continue;
    }
    node.animate([{ translate: (prior.x - object.x) / object.width * 100 + '% ' + (prior.y - object.y) / object.height * 100 + '%',
      scale: prior.width / object.width + ' ' + prior.height / object.height,
      rotate: ((prior.rotation ?? 0) - (object.rotation ?? 0)) + 'deg', transformOrigin: '0 0' },
    { translate: '0 0', scale: '1 1', rotate: '0deg', transformOrigin: '0 0' }], motion);
  }
  for (const [i, node] of textFields.entries()) {
    if (morph === 'byObject' || !previous) {
      node.animate([{ opacity: .05 }, { opacity: 1 }], motion);
      continue;
    }
    const granularity = morph === 'byChar' ? 'grapheme' : 'word';
    const segments = new Intl.Segmenter('zh', { granularity });
    const before = [...segments.segment(i === 0 ? previous.title : previous.subtitle)].map(item => item.segment);
    const after = [...segments.segment(node.textContent)];
    const used = new Set();
    node.replaceChildren(...after.map(({ segment }, index) => {
      const oldIndex = before.findIndex((text, pos) => text === segment && !used.has(pos));
      const span = el('span', 'slide-morph-unit', segment);
      if (!segment.trim()) return document.createTextNode(segment);
      if (oldIndex >= 0) used.add(oldIndex);
      queueMicrotask(() => span.animate([{ opacity: oldIndex >= 0 ? 1 : 0, translate: (oldIndex < 0 ? 0 : (oldIndex - index) * 13) + 'px 0' },
        { opacity: 1, translate: '0 0' }], motion));
      return span;
    }));
  }
}

export function slideShow(host, getDeck, getIndex, save) {
  const dialog = el('dialog', 'slide-projection');
  dialog.setAttribute('aria-label', '幻灯片放映');
  const { canvas, layer, paint } = projectionSurface();
  const detail = el('aside', 'slide-presenter');
  const notes = el('p'), elapsed = el('time'), countdown = el('time');
  detail.append(el('strong', '', '演讲备注'), notes, elapsed, countdown);
  const controls = el('div', 'slide-projection-controls');
  const status = el('span', 'office-muted');
  const prev = iconAction('left', '放映上一页', () => go(cursor - 1));
  const next = iconAction('right', '放映下一页', () => forward());
  const stop = iconAction('close', '退出放映', () => dialog.close());
  controls.append(prev, status, next, stop);
  dialog.append(canvas, detail, controls);
  host.append(dialog);
  let cursor = 0, sequence = [], stage, mode, queued = [], auto, clock, startTime, pageTime;
  let audience, audienceOpening = 0, audienceFrame = 0, audiencePlayed = 0;
  let rehearsal = new Map();
  let audio;
  const desktop = window.harnessDesktop;
  const publish = () => {
    if (audience != null) desktop.updateAuxiliary(audience, audienceState());
  };
  function audienceState() {
    const deck = getDeck();
    const { width, height } = slideDimensions(deck);
    return { frame: audienceFrame, played: audiencePlayed, slide: stage, page: sequence[cursor], total: deck.slides.length,
      deck: { size: 'custom', width, height, master: deck.master } };
  }
  function jump(target) {
    const index = getDeck().slides.findIndex(item => item.id === target);
    if (index < 0) return;
    if (!sequence.includes(index)) sequence.splice(cursor + 1, 0, index);
    go(sequence.indexOf(index));
  }
  const stopListening = desktop?.onAuxiliaryMessage?.(event => {
    if (audience == null || event.id !== audience) return;
    if (event.action === 'previous') go(cursor - 1);
    if (event.action === 'next') forward(event.clickOnly === true);
    if (event.action === 'jump') jump(event.target);
    if (event.action === 'close' || event.action === 'closed') dialog.close();
  });
  const clearAuto = () => clearTimeout(auto);
  const time = ms => [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60].map(n => String(n).padStart(2, '0')).join(':');
  function sound() {
    if (!audio || audio.state !== 'running') return;
    const tone = audio.createOscillator(), envelope = audio.createGain();
    tone.frequency.value = 660;
    envelope.gain.setValueAtTime(.12, audio.currentTime);
    envelope.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .23);
    tone.connect(envelope).connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + .24);
  }
  function go(nextIndex) {
    clearAuto();
    const deck = getDeck();
    if (nextIndex >= sequence.length && deck.show?.loop && mode !== 'preview') nextIndex = 0;
    if (nextIndex < 0 || nextIndex >= sequence.length) return;
    const page = sequence[nextIndex];
    const slide = deck.slides[page];
    if (!slide) return;
    if (mode === 'rehearse' && stage) rehearsal.set(stage.id, Date.now() - pageTime);
    const previous = stage;
    cursor = nextIndex;
    stage = slide;
    audienceFrame++;
    audiencePlayed = 0;
    pageTime = Date.now();
    queued = paint(slide, deck, page, deck.slides.length, previous);
    publish();
    const settings = transitionOptions(slide);
    if (settings.sound !== 'none') sound();
    status.textContent = (page + 1) + ' / ' + deck.slides.length;
    notes.textContent = slide.notes || '此页暂无备注';
    prev.disabled = cursor === 0;
    next.disabled = !queued.length && cursor === sequence.length - 1 && (!deck.show?.loop || mode === 'preview');
    if (!dialog.contains(document.activeElement) || document.activeElement?.disabled) canvas.focus({ preventScroll: true });
    if (settings.auto > 0 && mode === 'normal') auto = setTimeout(() => go(cursor + 1), settings.auto);
  }
  function forward(clickOnly = false) {
    if (queued.length) {
      queued.shift()();
      audiencePlayed++;
      publish();
      if (!queued.length && cursor === sequence.length - 1 && !getDeck().show?.loop) next.disabled = true;
    } else if (!clickOnly || transitionOptions(stage).click) {
      if (mode === 'rehearse' && cursor === sequence.length - 1) dialog.close();
      else go(cursor + 1);
    }
  }
  function launch(from = 'current', kind = 'normal') {
    const deck = getDeck();
    const selected = getIndex();
    const indexes = from === 'custom' ? (deck.show?.sequence ?? []).map(id => deck.slides.findIndex(slide => slide.id === id))
      : deck.slides.map((_, index) => index);
    sequence = kind === 'preview' || kind === 'reading' ? [selected] : indexes.filter(index => index >= 0 && !deck.slides[index].hidden);
    if (!sequence.length) sequence = [selected];
    if (!audio && typeof AudioContext === 'function') audio = new AudioContext();
    audio?.resume().catch(() => {});
    mode = kind;
    stage = null;
    rehearsal = new Map();
    startTime = Date.now();
    const external = deck.show?.display && ['normal', 'presenter'].includes(kind) && desktop?.openAuxiliary;
    detail.hidden = !external && !['presenter', 'rehearse'].includes(mode);
    dialog.showModal();
    go(from === 'current' ? Math.max(0, sequence.findIndex(index => index >= selected)) : 0);
    if (external) {
      const attempt = ++audienceOpening;
      void desktop.openAuxiliary({ kind: 'slide', name: '幻灯片观众屏', display: deck.show.display, state: audienceState() }).then(id => {
        if (id == null) return;
        if (attempt !== audienceOpening || !dialog.open) { desktop.closeAuxiliary(id); return; }
        audience = id;
        dialog.classList.add('slide-on-two-displays');
        publish();
      });
    }
    canvas.focus({ preventScroll: true });
    if (!detail.hidden) clock = setInterval(() => {
      elapsed.textContent = '已用 ' + time(Date.now() - startTime);
      countdown.textContent = deck.show?.countdown ? '倒计时 ' + time(Math.max(0, deck.show.countdown * 1000 - Date.now() + startTime)) : '';
    }, 200);
  }
  dialog.addEventListener('keydown', event => {
    if (event.target.closest('audio,video,a')) return;
    if (!['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', ' '].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'ArrowLeft' || event.key === 'PageUp') go(cursor - 1);
    else forward();
  });
  canvas.addEventListener('click', event => {
    if (!event.target.closest('audio,video,a,.slide-object-hotspot')) forward(true);
  });
  canvas.addEventListener('slide-jump', event => jump(event.detail));
  let destroyed = false;
  dialog.addEventListener('close', () => {
    audienceOpening++;
    if (audience != null) desktop.closeAuxiliary(audience);
    audience = undefined;
    dialog.classList.remove('slide-on-two-displays');
    clearAuto();
    clearInterval(clock);
    for (const media of layer.querySelectorAll('audio,video')) media.pause();
    layer.replaceChildren();
    if (mode !== 'rehearse' || destroyed || !stage) return;
    rehearsal.set(stage.id, Date.now() - pageTime);
    editDialog(host, '排练计时', [], () => {
      for (const slide of getDeck().slides) {
        const timing = rehearsal.get(slide.id);
        if (timing) slide.transitionOptions = { ...transitionOptions(slide), auto: Math.max(250, timing) };
      }
      save();
    }, '将用时设为自动换片').status.textContent = '已记录 ' + rehearsal.size + ' 页的用时。';
  });
  async function setup() {
    const deck = getDeck();
    const order = field('input', '自定义放映页码', (deck.show?.sequence ?? []).map(id => deck.slides.findIndex(s => s.id === id) + 1).filter(Boolean).join(', '));
    const loop = field('input', '循环放映');
    loop.type = 'checkbox';
    loop.checked = Boolean(deck.show?.loop);
    const seconds = numberField('演讲倒计时秒数', deck.show?.countdown ?? 0, 0, 36000);
    const displays = await desktop?.displays?.().catch(() => []) ?? [];
    if (!host.isConnected) return;
    const display = selectField('幻灯片放映显示器', [['', '当前窗口'], ...displays.map(item =>
      [item.id, item.label + ' · ' + item.width + '×' + item.height + (item.current ? '（当前显示器）' : '')])],
    displays.some(item => item.id === deck.show?.display) ? deck.show.display : '');
    editDialog(host, '放映设置', [['自定义放映顺序（用逗号隔开）', order], ['循环放映', loop], ['倒计时（秒）', seconds],
      ...(displays.length ? [['观众屏', display]] : [])], () => {
      const values = order.value.trim() ? order.value.split(/[,，\s]+/).map(Number) : [];
      if (values.some(n => !Number.isInteger(n) || n < 1 || n > deck.slides.length)) return '请输入有效的幻灯片页码。';
      deck.show = { sequence: values.map(n => deck.slides[n - 1].id), loop: loop.checked, countdown: seconds.valueAsNumber,
        display: display.value };
      save();
    });
  }
  return {
    launch,
    onClose(callback) { dialog.addEventListener('close', callback); },
    close() { destroyed = true; clearAuto(); clearInterval(clock); stopListening?.(); dialog.close(); void audio?.close().catch(() => {}); },
    controls: [
      toolGroup(iconAction('play-start', '从头开始放映', () => launch('start')), iconAction('play-current', '从当前页放映', () => launch()),
        iconAction('presenter', '演讲者视图', () => launch('current', 'presenter')), iconAction('show-settings', '放映设置', setup)),
      toolGroup(iconAction('play-list', '开始自定义放映', () => launch('custom')), iconAction('timer', '排练计时', () => launch('start', 'rehearse'))),
    ],
  };
}

export function numberField(label, value, min, max, step = 1) {
  const input = field('input', label, String(value));
  Object.assign(input, { type: 'number', min: String(min), max: String(max), step: String(step), required: true });
  return input;
}

export function slideTransitionDialog(host, slide, save, show) {
  const options = transitionOptions(slide);
  const direction = selectField('切换方向', Object.entries(slideDirections), options.direction);
  const duration = numberField('切换时长毫秒', options.duration, 100, 10000, 50);
  const auto = numberField('自动换片毫秒', options.auto, 0, 600000, 50);
  const click = field('input', '点击时换片');
  click.type = 'checkbox';
  click.checked = options.click;
  const sound = selectField('切换声音', [['none', '无声音'], ['chime', '提示音']], options.sound);
  const morph = selectField('平滑匹配方式', Object.entries(morphModes), options.morph ?? 'byObject');
  const { buttons, dialog } = editDialog(host, '切换选项', [['方向', direction], ['时长（毫秒）', duration],
    ['提示音', sound], ['点击换片', click], ['自动换片（毫秒，0 表示关闭）', auto], ...(slide.transition === 'morph' ? [['平滑匹配方式', morph]] : [])], () => {
    slide.transitionOptions = { direction: direction.value, duration: duration.valueAsNumber, sound: sound.value, click: click.checked, auto: auto.valueAsNumber,
      ...(slide.transition === 'morph' ? { morph: morph.value } : {}) };
    save();
  });
  buttons.prepend(action('预览已保存效果', () => { dialog.close(); show.launch('current', 'preview'); }));
}
