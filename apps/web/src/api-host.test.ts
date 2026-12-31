import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aiPlugin } from '../vite-plugin-ai';
import { practicePlugin } from '../vite-plugin-practice';
import { recordingsPlugin } from '../vite-plugin-recordings';
import { studiesPlugin } from '../vite-plugin-studies';

let dir: string;
let server: ViteDevServer;
let listener: http.Server;

/** Status of the answer to a request that says it is for this host, which fetch does not allow. */
function statusOf(method: string, url: string, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const { port } = listener.address() as AddressInfo;
    http
      .request(
        { host: '127.0.0.1', port, method, path: url, headers: { host, 'content-type': 'text/x' } },
        (res) => {
          res.resume();
          resolve(res.statusCode!);
        },
      )
      .on('error', reject)
      .end();
  });
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epart-host-'));
  const studiesDir = path.join(dir, 'studies');
  const repertoireDir = path.join(dir, 'repertoire');
  fs.mkdirSync(studiesDir);
  fs.writeFileSync(path.join(studiesDir, 'a.epart.yaml'), 'title: A\n');
  server = await createServer({
    root: dir,
    configFile: false,
    cacheDir: path.join(dir, '.vite'),
    optimizeDeps: { noDiscovery: true },
    server: {
      middlewareMode: true,
      ws: false,
      host: 'estudio.example',
      allowedHosts: ['baixo.example', '.casa.example'],
    },
    logLevel: 'error',
    plugins: [
      studiesPlugin({ studiesDir, repertoireDir }),
      recordingsPlugin({ repertoireDir, toolDir: dir }),
      practicePlugin({ file: path.join(dir, 'p.json'), earFile: path.join(dir, 'e.json') }),
      aiPlugin({ knowledgeDir: dir, env: {} }),
    ],
  });
  listener = http.createServer(server.middlewares);
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
});

afterAll(async () => {
  listener.closeAllConnections();
  await new Promise((resolve) => listener.close(resolve));
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('the address the API is asked at', () => {
  const ROUTES = [
    ['GET', '/api/studies'],
    ['POST', '/api/studies'],
    ['PUT', '/api/studies'],
    ['DELETE', '/api/studies?id=a'],
    ['GET', '/api/recordings/a.wav'],
    ['GET', '/api/transcribe'],
    ['POST', '/api/transcribe'],
    ['GET', '/api/progress'],
    ['POST', '/api/ear'],
    ['POST', '/api/generate'],
    ['POST', '/api/edit'],
  ] as const;

  it('cannot be the one of another site, made to lead to this computer', async () => {
    for (const host of ['evil.example:5173', 'localhost.evil.example', 'casa.example.evil.example']) {
      for (const [method, url] of ROUTES) {
        expect([method, url, await statusOf(method, url, host)]).toEqual([method, url, 403]);
      }
    }
    expect(fs.existsSync(path.join(dir, 'studies/a.epart.yaml'))).toBe(true);
  });

  it('can be this computer, by any name, or what the settings of Vite allow', async () => {
    const hosts = [
      'localhost:5173',
      'localhost',
      '127.0.0.1:5173',
      '[::1]:5173',
      '192.168.0.7:5173',
      'estudio.example:5173',
      'baixo.example',
      'casa.example',
      'sala.casa.example:5173',
    ];
    for (const host of hosts) {
      expect([host, await statusOf('GET', '/api/studies', host)]).toEqual([host, 200]);
    }
  });
});
