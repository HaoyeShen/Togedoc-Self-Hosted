import './studio/studio-language.ts';
import { wordEditor } from './word.mjs';
import { projectionSurface } from './slide-show.mjs';
import { el } from './ui.mjs';

const desktop = window.harnessDesktop;
const root = document.getElementById('aux-office');
const pending = document.getElementById('aux-state');

const initial = desktop && await desktop.auxiliaryState();
if (initial?.kind === 'word') reading(initial.state);
else if (initial?.kind === 'slide') projection(initial.state);
else pending.textContent = '请从 Togedoc Harness 的编辑器打开此窗口。';

function reading(state) {
  document.title = state.name + ' · 阅读窗口';
  document.body.dataset.window = 'word';
  pending.remove();
  const heading = el('header', 'aux-document-header');
  heading.dataset.i18nSkip = '';
  root.append(heading);
  const file = { content: readOnly(state.content) };
  const editor = wordEditor(root, file, () => {}, () => {});
  const scroll = root.querySelector('.word-scroll');
  let remoteScroll;
  scroll.addEventListener('scroll', () => {
    if (remoteScroll !== scroll.scrollTop) desktop.auxiliaryAction({ kind: 'scroll', ratio: scroll.scrollTop / Math.max(1, scroll.scrollHeight - scroll.clientHeight) });
    remoteScroll = undefined;
  });
  heading.textContent = state.name;
  desktop.onAuxiliaryMessage(({ state }) => {
    if (!state) return;
    if (typeof state.ratio === 'number') {
      remoteScroll = Math.round(state.ratio * (scroll.scrollHeight - scroll.clientHeight));
      scroll.scrollTop = remoteScroll;
    } else {
      file.content = readOnly(state.content);
      heading.textContent = state.name;
      document.title = state.name + ' · 阅读窗口';
      editor.refresh();
    }
  });
}

function readOnly(content) {
  return { ...content, review: { ...content.review, tracking: false, locked: true } };
}

function projection(state) {
  document.title = '幻灯片观众屏';
  document.body.dataset.window = 'slide';
  pending.remove();
  const { canvas, paint } = projectionSurface();
  root.append(canvas);
  let queue = [], previous, frame, played = 0;
  function update(state) {
    if (state.frame !== frame) {
      frame = state.frame;
      queue = paint(state.slide, state.deck, state.page, state.total, previous);
      previous = state.slide;
      played = 0;
    }
    while (played < state.played && queue.length) {
      queue.shift()();
      played++;
    }
  }
  update(state);
  canvas.addEventListener('slide-jump', event => desktop.auxiliaryAction({ kind: 'jump', target: event.detail }));
  canvas.addEventListener('click', event => {
    if (!event.target.closest('audio,video,a,.slide-object-hotspot')) desktop.auxiliaryAction({ kind: 'next', clickOnly: true });
  });
  window.addEventListener('keydown', event => {
    if (event.target.closest?.('video,audio')) return;
    if (['ArrowRight','PageDown',' '].includes(event.key)) desktop.auxiliaryAction({ kind: 'next' });
    if (['ArrowLeft','PageUp'].includes(event.key)) desktop.auxiliaryAction({ kind: 'previous' });
    if (event.key === 'Escape') desktop.auxiliaryAction({ kind: 'close' });
  });
  desktop.onAuxiliaryMessage(({ state }) => { if (state) update(state); });
  canvas.focus();
}
