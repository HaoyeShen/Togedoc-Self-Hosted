// Imported exclusively by the Harness test process.
import net from 'node:net';
import { writeFileSync } from 'node:fs';

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const target = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof target === 'object' ? target.host : args[1];
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) {
    writeFileSync(process.env.TEST_GUARD, 'Harness attempted an external connection');
    throw new Error('Only loopback is available in test');
  }
  return connect.apply(this, args);
};
