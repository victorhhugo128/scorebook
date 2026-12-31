import net from 'node:net';

/**
 * Posts a body as the browser does, which only looks at the answer once everything was taken in.
 * `fetch` in Node reads the answer at once, whatever happens to the rest. Another request in the
 * same connection, which is only read after the whole body, tells whether that happened.
 */
export function sendLikeBrowser(
  url: string,
  type: string,
  body: Buffer,
): Promise<{ status: number; body: unknown }> {
  const { hostname, port, host, pathname, search } = new URL(url);
  return new Promise((resolve, reject) => {
    let received = '';
    const socket = net.connect(Number(port), hostname, () => {
      socket.write(
        `POST ${pathname}${search} HTTP/1.1\r\nHost: ${host}\r\nContent-Type: ${type}\r\n` +
          `Content-Length: ${body.length}\r\n\r\n`,
      );
      socket.write(body);
      socket.write(`GET ${pathname} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
    });
    socket.on('data', (chunk) => (received += chunk.toString()));
    socket.on('error', reject);
    socket.on('close', () => {
      const [, answer, next] = received.split('HTTP/1.1 ');
      if (!next) return reject(new Error('The connection dropped before the end of the body.'));
      const [head, json] = answer.split('\r\n\r\n');
      resolve({ status: Number(head.split(' ')[0]), body: JSON.parse(json) });
    });
  });
}
