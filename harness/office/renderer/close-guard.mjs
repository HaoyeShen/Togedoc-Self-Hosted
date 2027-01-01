import { action, el } from './ui.mjs';

export function installCloseGuard(currentDocument) {
  const desktop = window.harnessDesktop;
  let prompt;
  let approved;
  window.addEventListener('beforeunload', event => {
    const current = currentDocument();
    const ticket = approved;
    approved = undefined;
    if (!current?.connection.unsaved) return;
    if (ticket && ticket.document === current && ticket.revision === current.revision &&
        performance.now() < ticket.expires) return;
    event.preventDefault();
    event.returnValue = '';
  });

  // A normal browser owns the last-chance beforeunload prompt. Electron can
  // keep its window open and ask inside it without a blocking native sheet.
  desktop?.onCloseBlocked?.(() => {
    if (prompt?.open) return;
    const owner = currentDocument();
    if (!owner) return desktop.answerClose(false);
    const box = el('dialog', 'studio-confirm');
    prompt = box;
    const heading = el('h2', '', '有未保存的修改');
    heading.id = 'studio-discard-heading';
    const message = el('p', '', '当前云端文档还有未保存的修改。确定放弃这些修改并关闭窗口吗？');
    message.id = 'studio-discard-body';
    box.setAttribute('aria-labelledby', heading.id);
    box.setAttribute('aria-describedby', message.id);
    const cancel = action('继续编辑', () => box.close(), '');
    const discard = action('放弃修改并关闭', () => box.close('discard'), 'danger');
    box.append(heading, message, cancel, discard);
    box.addEventListener('close', () => {
      box.remove();
      if (prompt !== box) return;
      prompt = undefined;
      const confirmed = box.returnValue === 'discard' && owner === currentDocument();
      if (confirmed) {
        // One attempt only. A later edit or a different document must prompt again.
        approved = { document: owner, revision: owner.revision, expires: performance.now() + 1500 };
        const ticket = approved;
        setTimeout(() => { if (approved === ticket) approved = undefined; }, 1500);
      }
      desktop.answerClose(confirmed);
    }, { once:true });
    document.body.append(box);
    box.showModal();
    cancel.focus();
  });
}
