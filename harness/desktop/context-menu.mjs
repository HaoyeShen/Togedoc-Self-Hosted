// Menus live in the renderer, including the auxiliary windows. Suppress
// Chromium's native menu even if a control consumes the bubbling DOM event.
export function installContextMenu(window) {
  window.webContents.on('context-menu', event => event.preventDefault());
}
