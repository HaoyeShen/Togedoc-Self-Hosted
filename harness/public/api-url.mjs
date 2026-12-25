export function apiUrl(value, provider) {
  let address = String(value ?? '').trim();
  if (/^\d{1,5}$/.test(address)) {
    if (Number(address) < 1 || Number(address) > 65535) throw new Error('Invalid port');
    address = '127.0.0.1:' + address;
  }
  if (/^(localhost|127\.0\.0\.1|\[::1\]):\d+(?:[/?]|$)/i.test(address)) {
    address = 'http://' + address;
    const url = new URL(address);
    if (provider !== 'custom' && url.pathname === '/') url.pathname = '/v1';
    address = url.href;
  }
  const url = new URL(address);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash || url.port === '0') {
    throw new Error('Invalid endpoint');
  }
  return url;
}
