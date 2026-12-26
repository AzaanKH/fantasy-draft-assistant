import { expect, it } from 'vitest';
import type { IncomingMessage } from 'node:http';
import { isSameOriginApiRequest } from './vite-security.js';

it('accepts canonical port-80 origins only for the exact loopback hosts', () => {
  const request = (host: string, origin: string): IncomingMessage => ({
    headers: { host, origin, 'sec-fetch-site': 'same-origin' },
  }) as unknown as IncomingMessage;
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    expect(isSameOriginApiRequest(request(host, `http://${host}`), 80)).toBe(true);
    expect(isSameOriginApiRequest(request(`${host}:80`, `http://${host}`), 80)).toBe(true);
    expect(isSameOriginApiRequest(request(host, `http://${host}:80`), 80)).toBe(true);
    expect(isSameOriginApiRequest(request(host, `http://${host}`), 3000)).toBe(false);
  }
  for (const host of ['attacker.invalid', 'localhost.attacker.invalid', '127.0.0.2', 'localhost:3000']) {
    expect(isSameOriginApiRequest(request(host, `http://${host}`), 80)).toBe(false);
  }
  for (const origin of ['http://127.0.0.1', 'https://localhost', 'http://localhost:3000', 'http://localhost/path', 'http://user@localhost', 'null']) {
    expect(isSameOriginApiRequest(request('localhost:80', origin), 80)).toBe(false);
  }
});
