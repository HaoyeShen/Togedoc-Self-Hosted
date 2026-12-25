(() => {
  const key = 'togedoc-harness-page-theme';
  const modes = {
    green: ['#19704a','#eef3ef'], blue: ['#0e61f2','#eaf0fa'],
    dark: ['#7ea7ff','#121925'], custom: ['#7048bf','#f0edf7']
  };
  const valid = color => /^#[0-9a-f]{6}$/i.test(color);
  const read = k => { try { return localStorage.getItem(k); } catch { return null; } };
  function write(k,value) { try { localStorage.setItem(k,value); } catch {} }
  function blend(a,b,t) {
    const channels = [1,3,5].map(i => Math.round(parseInt(a.slice(i,i+2),16)*(1-t)+parseInt(b.slice(i,i+2),16)*t));
    return '#'+channels.map(x=>x.toString(16).padStart(2,'0')).join('');
  }
  function luminance(hex) {
    const c = [1,3,5].map(i => parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=0.04045?v/12.92:((v+.055)/1.055)**2.4);
    return .2126*c[0]+.7152*c[1]+.0722*c[2];
  }
  function contrast(a,b) {
    const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
  }
  const inkOn = bg => contrast('#111825',bg)>contrast('#ffffff',bg)?'#111825':'#ffffff';
  function legible(color,bg) {
    const end=inkOn(bg);
    for(let n=0;n<=20;n++) {const shade=blend(color,end,n/20);if(contrast(shade,bg)>=4.5)return shade;}
    return end;
  }
  const root=document.documentElement;
  function apply(mode,accent,canvas) {
    if(!Object.hasOwn(modes,mode)) mode='green';
    if(!valid(accent))accent=modes.custom[0];
    if(!valid(canvas))canvas=modes.custom[1];
    const [brand,base]=mode==='custom'?[accent,canvas]:modes[mode];
    const dark=inkOn(base)==='#ffffff';
    const surface=blend(base,'#ffffff',dark?.055:.82), ink=inkOn(base);
    const selected=blend(surface,brand,dark?.22:.15);
    const link=legible(brand,selected);
    const palette={brand,canvas:base,surface,ink:blend(ink,base,.065),
      secondary:legible(blend(ink,base,.32),surface), muted:legible(blend(ink,base,.41),base),
      sidebar:blend(base,brand,dark?.045:.06),selected,soft:blend(base,surface,.30),
      border:blend(base,ink,dark?.28:.25),mid:blend(base,brand,.44),
      hover:blend(brand,inkOn(brand)==='#ffffff'?'#000000':'#ffffff',.15), link,
      'on-brand':inkOn(brand),'on-hover':inkOn(blend(brand,inkOn(brand)==='#ffffff'?'#000000':'#ffffff',.15))};
    for(const [name,value] of Object.entries(palette))root.style.setProperty('--palette-'+name,value);
    root.dataset.theme=mode;root.dataset.scheme=dark?'dark':'light';
    root.dataset.customAccent=accent;root.dataset.customCanvas=canvas;
    root.style.colorScheme=root.dataset.scheme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',brand);
    window.dispatchEvent(new Event('togedoc-appearance'));
  }
  function restore(){apply(read(key)||'green',read(key+'-accent'),read(key+'-canvas'));}
  window.setTogedocAppearance=(mode,accent=root.dataset.customAccent,canvas=root.dataset.customCanvas)=>{
    apply(mode,accent,canvas);write(key,root.dataset.theme);write(key+'-accent',root.dataset.customAccent);write(key+'-canvas',root.dataset.customCanvas);
  };
  window.addEventListener('storage',e=>{if(!e.key||[key,key+'-accent',key+'-canvas'].includes(e.key))restore();});
  restore();
})();

document.addEventListener('DOMContentLoaded',()=>{
  const dialog = document.getElementById('appearance-dialog');
  if (!dialog) return;
  const modes = [...dialog.querySelectorAll('[name=page-theme]')];
  const pickers = ['accent', 'canvas'].map(key => ({
    color: dialog.querySelector('#theme-' + key), hex: dialog.querySelector('[data-hex=' + key + ']'),
  }));
  function sync() {
    const { theme, customAccent, customCanvas } = document.documentElement.dataset;
    modes.forEach(input => { input.checked = input.value === theme; });
    dialog.querySelector('#custom-palette').hidden = theme !== 'custom';
    pickers.forEach(({ color, hex }, i) => {
      color.value = hex.value = [customAccent, customCanvas][i];
    });
  }
  function change() { window.setTogedocAppearance('custom', ...pickers.map(p => p.color.value)); }
  for (const mode of modes) mode.addEventListener('change', () => window.setTogedocAppearance(mode.value));
  for (const { color, hex } of pickers) {
    color.addEventListener('input', change);
    hex.addEventListener('input', () => {
      if (/^#?[a-f\d]{6}$/i.test(hex.value)) {
        color.value = '#' + hex.value.replace(/^#/, '');
        change();
      }
    });
    hex.addEventListener('blur', () => { hex.value = color.value; });
  }
  document.querySelectorAll('[data-appearance]').forEach(b => b.addEventListener('click', () => { sync(); dialog.showModal(); }));
  dialog.querySelector('button').addEventListener('click', () => dialog.close());
  window.addEventListener('togedoc-appearance', sync);
  sync();
});
