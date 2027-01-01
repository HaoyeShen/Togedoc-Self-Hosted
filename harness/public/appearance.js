(() => {
  const key = 'togedoc-harness-page-theme';
  const modes = {
    blue: ['#2563eb', '#f6f8fb'],
    dark: ['#60a5fa', '#0b1120'],
    custom: ['#6366f1', '#f6f7fb']
  };
  const valid = color => /^#[0-9a-f]{6}$/i.test(color);
  const read = k => { try { return localStorage.getItem(k); } catch { return null; } };
  function write(k, value) { try { localStorage.setItem(k, value); } catch {} }
  function blend(a, b, t) {
    const channels = [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t));
    return '#' + channels.map(x => x.toString(16).padStart(2, '0')).join('');
  }
  function luminance(hex) {
    const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
  }
  function contrast(a, b) {
    const x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
  }
  const inkOn = bg => contrast('#0f172a', bg) > contrast('#ffffff', bg) ? '#0f172a' : '#ffffff';
  function legible(color, bg) {
    const end = inkOn(bg);
    for (let n = 0; n <= 20; n++) {
      const shade = blend(color, end, n / 20);
      if (contrast(shade, bg) >= 4.5) return shade;
    }
    return end;
  }
  const root = document.documentElement;
  function apply(mode, accent, canvas) {
    if (!Object.hasOwn(modes, mode)) mode = 'blue';
    if (!valid(accent)) accent = modes.custom[0];
    if (!valid(canvas)) canvas = modes.custom[1];
    const [brand, base] = mode === 'custom' ? [accent, canvas] : modes[mode];
    const dark = inkOn(base) === '#ffffff';
    const surface = dark ? blend(base, '#ffffff', .085) : '#ffffff', ink = inkOn(base);
    const sidebar = dark ? blend(base, '#ffffff', .032) : '#ffffff';
    const selected = blend(surface, brand, dark ? .22 : .10);
    const link = legible(brand, selected);
    const palette = {
      brand, canvas: base, surface, ink: blend(ink, base, .04),
      secondary: legible(blend(ink, base, .34), surface), muted: legible(blend(ink, base, .46), base),
      sidebar, selected, soft: blend(base, surface, dark ? .44 : .56),
      border: blend(base, ink, dark ? .14 : .085), 'border-strong': blend(base, ink, dark ? .24 : .165),
      mid: blend(base, brand, dark ? .34 : .32),
      hover: blend(brand, inkOn(brand) === '#ffffff' ? '#000000' : '#ffffff', .14), link,
      'on-brand': inkOn(brand), 'on-hover': inkOn(blend(brand, inkOn(brand) === '#ffffff' ? '#000000' : '#ffffff', .14))
    };
    for (const [name, value] of Object.entries(palette)) root.style.setProperty('--palette-' + name, value);
    root.dataset.theme = mode;
    root.dataset.scheme = dark ? 'dark' : 'light';
    root.dataset.customAccent = accent;
    root.dataset.customCanvas = canvas;
    root.style.colorScheme = root.dataset.scheme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', brand);
    window.dispatchEvent(new Event('togedoc-appearance'));
  }
  function restore() { apply(read(key) || 'blue', read(key + '-accent'), read(key + '-canvas')); }
  window.setTogedocAppearance = (mode, accent = root.dataset.customAccent, canvas = root.dataset.customCanvas) => {
    apply(mode, accent, canvas);
    write(key, root.dataset.theme);
    write(key + '-accent', root.dataset.customAccent);
    write(key + '-canvas', root.dataset.customCanvas);
  };
  window.addEventListener('storage', e => {
    if (!e.key || [key, key + '-accent', key + '-canvas'].includes(e.key)) restore();
  });
  restore();
})();
