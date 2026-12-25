import { action, el, field, iconAction, downloadFile } from './ui.mjs';

export function drawInk(host, onInsert) {
  const dialog = el('dialog', 'office-edit-dialog office-ink-dialog');
  dialog.setAttribute('aria-label', '画笔');
  const canvas = el('canvas', 'office-ink-canvas');
  canvas.width = 900;
  canvas.height = 490;
  const pen = field('input', '画笔颜色');
  pen.type = 'color';
  pen.value = '#315e46';
  const width = field('input', '画笔粗细', '5');
  Object.assign(width, { type: 'range', min: '2', max: '24' });
  const apply = action('插入笔迹', () => {
    onInsert(canvas.toDataURL('image/png'));
    dialog.close();
  }, 'office-button primary');
  apply.disabled = true;
  const bar = el('div', 'office-ink-bar');
  const context = canvas.getContext('2d');
  bar.append(pen, width, iconAction('erase', '清空笔迹', () => {
    context.clearRect(0, 0, canvas.width, canvas.height);
    apply.disabled = true;
  }));
  let pointer = null, last;
  const location = event => {
    const rect = canvas.getBoundingClientRect();
    return [(event.clientX - rect.left) * canvas.width / rect.width, (event.clientY - rect.top) * canvas.height / rect.height];
  };
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    last = location(event);
    context.fillStyle = pen.value;
    context.beginPath();
    context.arc(...last, Number(width.value) / 2, 0, Math.PI * 2);
    context.fill();
    apply.disabled = false;
  });
  canvas.addEventListener('pointermove', event => {
    if (pointer !== event.pointerId) return;
    const point = location(event);
    context.strokeStyle = pen.value;
    context.lineWidth = Number(width.value);
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(...last);
    context.lineTo(...point);
    context.stroke();
    last = point;
  });
  canvas.addEventListener('lostpointercapture', () => { pointer = null; });
  const controls = el('div', 'office-edit-dialog-actions');
  controls.append(action('取消', () => dialog.close()), apply);
  dialog.append(el('h3', '', '画笔'), bar, canvas, controls);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  host.append(dialog);
  dialog.showModal();
}

export async function captureImage(onInsert, toast) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false });
    const video = el('video');
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    if (!video.videoWidth) throw Error();
    const width = Math.min(video.videoWidth, 1920), height = Math.round(video.videoHeight * width / video.videoWidth);
    const canvas = el('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(video, 0, 0, width, height);
    video.pause();
    onInsert(canvas.toDataURL('image/jpeg', .92));
  } catch (error) {
    if (!['NotAllowedError', 'AbortError'].includes(error.name)) toast('无法从系统选择的画面获取截图。');
  } finally { for (const track of stream?.getTracks() ?? []) track.stop(); }
}

export function screenRecorder(host, context, toast) {
  const bar = el('div', 'office-recording');
  bar.hidden = true;
  const label = el('span', '', '正在录制画面');
  const stop = iconAction('stop', '停止并保存录屏', () => finish());
  bar.append(label, stop);
  host.append(bar);
  let stream, recorder, started, destroyed, showEnded, cancelled;
  function finish(discard = false) {
    cancelled = discard;
    if (recorder?.state === 'recording') recorder.stop();
    for (const track of stream?.getTracks() ?? []) track.stop();
    bar.hidden = true;
  }
  async function record(show) {
    if (started || recorder?.state === 'recording') return;
    started = true;
    cancelled = false;
    showEnded = false;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 24, max: 30 } }, audio: true });
      if (destroyed) { finish(true); return; }
      const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
      recorder = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 3000000 });
      const chunks = [];
      let size = 0;
      recorder.addEventListener('dataavailable', event => {
        if (!event.data.size || cancelled) return;
        chunks.push(event.data);
        size += event.data.size;
        if (size > 90 * 1024 * 1024) finish();
      });
      recorder.addEventListener('stop', async () => {
        if (!cancelled && chunks.length) {
          const type = recorder.mimeType.split(';')[0] || 'video/webm';
          const filename = (context?.fileName?.() ?? '演示文稿') + ' · 录屏.' + (type === 'video/mp4' ? 'mp4' : 'webm');
          const bytes = await new Blob(chunks, { type }).arrayBuffer();
          if (context?.saveLocal) await context.saveLocal(filename, bytes, type);
          else downloadFile(bytes, type, filename);
        }
      });
      stream.getVideoTracks()[0]?.addEventListener('ended', () => finish(), { once: true });
      recorder.start(500);
      bar.hidden = false;
      if (show) { showEnded = true; show(); }
    } catch (error) {
      finish(true);
      if (!['NotAllowedError', 'AbortError'].includes(error.name)) toast('当前环境无法开始录屏。');
    } finally { started = false; }
  }
  return {
    record,
    closeShow() { if (showEnded && recorder?.state === 'recording') finish(); showEnded = false; },
    destroy() { destroyed = true; if (recorder?.state === 'recording') finish(true); },
  };
}
