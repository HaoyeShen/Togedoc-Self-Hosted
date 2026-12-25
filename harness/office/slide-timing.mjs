import { clamp, slideAnimations } from './slide-model.mjs';

const presets = {
  appear: { id: 1 }, fade: { id: 10, filter: 'fade' }, wipe: { id: 22, filter: 'wipe(right)' },
  fly: { id: 2 }, blinds: { id: 3, filter: 'blinds(horizontal)' }, box: { id: 4, filter: 'box(out)' },
  diamond: { id: 8, filter: 'diamond(out)' }, wheel: { id: 21, filter: 'wheel(4)' },
  slow: { id: 7 }, stairs: { id: 19, filter: 'strips(downRight)' },
};

const directions = {
  left: { name: 'ppt_x', offset: '-.65', filter: 'right', subtype: 8 },
  right: { name: 'ppt_x', offset: '+.65', filter: 'left', subtype: 2 },
  up: { name: 'ppt_y', offset: '+.65', filter: 'up', subtype: 4 },
  down: { name: 'ppt_y', offset: '-.65', filter: 'down', subtype: 1 },
};

export function writeSlideTiming(xml, slide) {
  const nativeIds = new Map([...xml.matchAll(/<p:cNvPr\b[^>]*\bid="(\d+)"[^>]*\bname="togedoc-object-[A-Za-z]+-(\d+)"/g)]
    .map(([, id, index]) => [Number(index), id]));
  const effects = (slide.objects ?? []).flatMap((object, index) => {
    const animation = object.animation;
    const spid = nativeIds.get(index);
    return animation && (Object.hasOwn(presets, animation.effect) || animation.effect === 'number') && spid ? [{ animation, spid, index }] : [];
  }).sort((a, b) => (a.animation.order ?? a.index) - (b.animation.order ?? b.index));
  if (!effects.length) return '';
  let nextId = 3;
  function parallel({ animation, spid }) {
    const preset = presets[animation.effect] ?? presets.fade;
    const target = '<p:tgtEl><p:spTgt spid="' + spid + '"/></p:tgtEl>';
    const duration = clamp(Math.round(Number(animation.duration) || 500), 100, 5000);
    const delay = clamp(Math.round(Number(animation.delay) || 0), 0, 15000);
    const direction = directions[animation.direction] ?? directions.left;
    const condition = '<p:stCondLst><p:cond delay="' + delay + '"/></p:stCondLst>';
    const effectId = nextId++;
    const visible = '<p:set><p:cBhvr><p:cTn id="' + nextId++ + '" dur="1" fill="hold"/>' + target +
      '<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>';
    const filter = animation.effect === 'wipe' ? 'wipe(' + direction.filter + ')' : preset.filter;
    const behavior = () => '<p:cBhvr><p:cTn id="' + nextId++ + '" dur="' + duration + '"/>' + target;
    let animate = filter ? '<p:animEffect transition="in" filter="' + filter + '">' + behavior() + '</p:cBhvr></p:animEffect>' : '';
    if (['fly', 'slow'].includes(animation.effect)) {
      const key = direction.name;
      const distance = animation.effect === 'slow' ? direction.offset.replace('.65', '.20') : direction.offset;
      animate = '<p:anim calcmode="lin" valueType="num">' + behavior() + '<p:attrNameLst><p:attrName>' + key +
        '</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:strVal val="#' + key + distance +
        '"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="#' + key + '"/></p:val></p:tav></p:tavLst></p:anim>';
    }
    const trigger = ({ click: 'clickEffect', after: 'afterEffect' })[animation.start] ?? 'withEffect';
    return '<p:par><p:cTn id="' + effectId + '" presetID="' + preset.id +
      '" presetClass="entr" presetSubtype="' + (['wipe', 'fly', 'slow'].includes(animation.effect) ? direction.subtype : 0) + '" fill="hold" nodeType="' + trigger + '">' + condition +
      '<p:childTnLst>' + visible + animate + '</p:childTnLst></p:cTn></p:par>';
  }
  const groups = [];
  for (const item of effects) {
    if (!groups.length || item.animation.start === 'click') groups.push({ click: item.animation.start === 'click', items: [] });
    groups.at(-1).items.push(item);
  }
  const timeline = groups.map(group => '<p:par><p:cTn id="' + nextId++ + '" fill="hold"><p:stCondLst><p:cond delay="' +
    (group.click ? 'indefinite' : '0') + '"/></p:stCondLst><p:childTnLst>' + group.items.map(parallel).join('') + '</p:childTnLst></p:cTn></p:par>').join('');
  return '<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>' +
    '<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>' +
    timeline + '</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>' +
    '<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>';
}

export function readSlideTiming(timing) {
  const motions = new Map();
  const effectOf = new Map(Object.entries(presets).map(([key, value]) => [String(value.id), key]));
  function traverse(tree) {
    if (!tree || typeof tree !== 'object') return;
    const node = tree['p:cTn'];
    if (node?.['@_presetClass'] === 'entr') {
      const effect = effectOf.get(node['@_presetID']);
      const children = node['p:childTnLst'];
      const animation = children?.['p:animEffect']?.['p:cBhvr'] ?? children?.['p:anim']?.['p:cBhvr'];
      const target = animation ?? children?.['p:set']?.['p:cBhvr'];
      const id = target?.['p:tgtEl']?.['p:spTgt']?.['@_spid'];
      if (id && Object.hasOwn(slideAnimations, effect)) {
        const start = node['p:stCondLst']?.['p:cond']?.['@_delay'];
        const duration = animation?.['p:cTn']?.['@_dur'];
        const startMode = ({ clickEffect: 'click', afterEffect: 'after' })[node['@_nodeType']] ?? 'with';
        const side = Object.keys(directions).find(key => String(directions[key].subtype) === node['@_presetSubtype']);
        motions.set(String(id), { effect, delay: clamp(Number(start) || 0, 0, 15000), duration: clamp(Number(duration) || 500, 100, 5000),
          ...(startMode === 'with' ? {} : { start: startMode }), ...(side ? { direction: side } : {}) });
      }
    }
    for (const child of Object.values(tree)) traverse(child);
  }
  traverse(timing);
  return motions;
}
