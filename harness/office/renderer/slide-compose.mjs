import { embeddedImage, limits, validColor } from '../model.mjs';
import { slideDimensions } from '../slide-model.mjs';
import { positionSlidePicture, slideColor, slideFurniture } from './slide-show.mjs';
import { makeContents, makeTemplate, slideOutline, templateNames } from '../slide-layouts.mjs';
import { action, el, iconAction, toolGroup } from './ui.mjs';
import { outlineDialog } from './outline-dialog.mjs';
import { renderSlideObjects } from './slide-objects.mjs';

export function slideCompose(host, getDeck, current, insert, toast) {
  const available = () => limits.slides - getDeck().slides.length;
  const gallery = iconAction('layout-gallery','插入模板页',() => {
    const dialog = el('dialog','office-edit-dialog slide-gallery');
    dialog.setAttribute('aria-label','插入模板页');
    const list = el('div','slide-gallery-list');
    const header = el('div','slide-gallery-heading');
    header.append(el('h3','','插入模板页'),iconAction('close','关闭',() => dialog.close()));
    dialog.append(header,el('p','office-muted','在当前页后插入。双击文字或图形可以编辑。'),list);
    for (const [kind,name] of Object.entries(templateNames)) {
      const slide = makeTemplate(kind,current(),document.documentElement.lang);
      const choice = action('',() => {
        dialog.close();
        insert([slide]);
      },'slide-gallery-option');
      choice.setAttribute('aria-label',name);
      const frame = el('div','slide-gallery-preview');
      frame.setAttribute('aria-hidden','true');
      frame.dataset.i18nSkip = '';
      frame.style.backgroundColor = slide.color;
      const title = el('strong','',slide.title);
      title.style.color = slide.titleColor;
      const layer = el('div','slide-object-layer');
      renderSlideObjects(layer,slide);
      frame.append(title,layer);
      choice.append(frame,el('span','',name));
      list.append(choice);
    }
    dialog.addEventListener('close',() => dialog.remove(),{once:true});
    host.append(dialog);
    dialog.showModal();
    list.firstElementChild.focus();
  });
  const outline = iconAction('outline-slides','从大纲生成多页',() => {
    outlineDialog(host,'从大纲生成多页','每个标题生成一页，缩进或列举要点作为正文。支持 Markdown 标题。',
      source => slideOutline(source,available(),current()),({slides}) => insert(slides));
  });
  const contents = iconAction('slide-contents','插入可跳转目录',() => {
    const slides = makeContents(getDeck().slides,current(),document.documentElement.lang);
    if (!slides.length) return toast('请先添加可以放映的页面。');
    if (slides.length > available()) return toast('幻灯片数量超出剩余容量。');
    insert(slides);
  });
  return { group:toolGroup(gallery,outline,contents),
    refresh() { gallery.disabled = outline.disabled = contents.disabled = !available(); } };
}

// Keep the rail and sorter lightweight even in a 200-page deck. Only materialize
// the pages in and around the viewport. Miniatures have no links or media players.
export function slideMinis(rail) {
  const pending = new WeakMap();
  const observer = typeof IntersectionObserver === 'function' && new IntersectionObserver(entries => {
    for (const {target,isIntersecting} of entries) {
      if (!isIntersecting || !rail.contains(target)) continue;
      observer.unobserve(target);
      pending.get(target)?.();
      pending.delete(target);
    }
  },{root:rail,rootMargin:'240px'});
  function draw(thumb, slide, deck, position) {
    thumb.replaceChildren();
    slideFurniture(thumb,deck,position,deck.slides.length);
    if (embeddedImage(slide.image)) {
      const image = el('img','slide-mini-picture');
      image.alt = '';
      image.draggable = false;
      image.src = slide.image;
      positionSlidePicture(image,slide);
      thumb.append(image);
    }
    const title = el('strong','slide-mini-title',slide.title || '未命名页');
    const body = el('span','slide-mini-body',slide.subtitle || '');
    const art = el('span','slide-mini-layer');
    title.style.color = validColor(slide.titleColor,'#0f172a');
    body.style.color = validColor(slide.bodyColor,'#475569');
    renderSlideObjects(art,slide,() => el('span','slide-mini-part'));
    thumb.append(title,body,art);
  }
  return {
    attach(thumb,slide,deck,position,active) {
      const size = slideDimensions(deck);
      thumb.setAttribute('aria-hidden','true');
      thumb.dataset.i18nSkip = '';
      thumb.dataset.layout = slide.layout;
      thumb.style.aspectRatio = String(size.width / size.height);
      thumb.style.backgroundColor = slideColor(slide,deck);
      thumb.classList.toggle('has-picture',embeddedImage(slide.image));
      if (active || !observer) return draw(thumb,slide,deck,position);
      pending.set(thumb,() => draw(thumb,slide,deck,position));
      observer.observe(thumb);
    },
    draw, clear() { if (observer) observer.disconnect(); },
  };
}
