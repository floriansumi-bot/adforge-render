/* AdForge render service — thin wrapper around the HyperFrames CLI.
   POST /render  { html }                         (convenience: one HTML composition)
            OR   { files:[{path, content(base64)}] }  (HyperFrames' native shape)
            -> streams back a video/mp4
   GET  /healthz -> "ok"
   GET  /status/:id -> stub (this service is synchronous)

   Spawns `hyperframes render <dir> -o out.mp4` under plain node (no bun/ESM-interop
   issues), streams the MP4 on exit 0, cleans the tmp dir. Permissive CORS so a static
   AdForge page on any origin can call it. */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

const PORT = Number(process.env.PORT ?? 8080);
const HYPERFRAMES_BIN = resolve('node_modules/.bin/hyperframes');
const RENDER_TIMEOUT_MS = Number(process.env.RENDER_TIMEOUT_MS ?? 600_000); // 10 min
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES ?? 60 * 1024 * 1024); // base64 HTML + inlined images

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-allow-headers': 'content-type'
};

// Reject any path that escapes the workdir (path-traversal guard).
function safeJoin(root, p) {
  const full = resolve(root, p);
  if (full !== root && !full.startsWith(root + sep)) throw new Error('path escapes workdir: ' + p);
  return full;
}

function readBody(req) {
  return new Promise((res, rej) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) { rej(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => res(Buffer.concat(chunks)));
    req.on('error', rej);
  });
}

function sendJson(res, code, obj) {
  res.writeHead(code, { ...CORS, 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
}

const server = createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }

  if (req.method === 'GET' && req.url === '/healthz') {
    res.writeHead(200, { ...CORS, 'content-type': 'text/plain' });
    return res.end('ok');
  }

  if (req.method === 'GET' && req.url?.startsWith('/status/')) {
    return sendJson(res, 200, { state: 'unsupported', note: 'service is synchronous; POST /render returns the MP4' });
  }

  if (req.method !== 'POST' || req.url !== '/render') {
    return sendJson(res, 404, { error: 'not found' });
  }

  const t0 = Date.now();
  let workdir;
  try {
    const raw = await readBody(req);
    const body = JSON.parse(raw.toString('utf8'));

    // Accept either the native {files:[...]} or a convenience {html}.
    let files = body.files;
    if (!Array.isArray(files) || files.length === 0) {
      if (typeof body.html === 'string' && body.html.length) {
        files = [{ path: 'composition/index.html', content: Buffer.from(body.html, 'utf8').toString('base64') }];
      } else {
        throw new Error('body.files must be a non-empty array (or provide body.html)');
      }
    }

    workdir = await mkdtemp(join(tmpdir(), 'hf-'));
    let entryDir = null;
    for (const f of files) {
      if (!f || typeof f.path !== 'string' || typeof f.content !== 'string') {
        throw new Error('each file needs {path, content(base64)}');
      }
      const dest = safeJoin(workdir, f.path);
      await mkdir(resolve(dest, '..'), { recursive: true });
      await writeFile(dest, Buffer.from(f.content, 'base64'));
      if (f.path.endsWith('index.html')) entryDir = resolve(dest, '..');
    }
    if (!entryDir) throw new Error('no index.html among files');

    const outFile = join(workdir, 'out.mp4');
    const args = ['render', entryDir, '-o', outFile, '--workers', 'auto'];
    if (body.opts?.fps) args.push('--fps', String(body.opts.fps));
    if (body.opts?.quality) args.push('--quality', String(body.opts.quality));

    const child = spawn(HYPERFRAMES_BIN, args, { cwd: workdir, env: process.env });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (e) => {
      if (!res.headersSent) sendJson(res, 500, { error: 'failed to start renderer: ' + e.message });
      rm(workdir, { recursive: true, force: true }).catch(() => {});
    });

    const killer = setTimeout(() => {
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5000);
    }, RENDER_TIMEOUT_MS);

    child.on('close', async (code) => {
      clearTimeout(killer);
      try {
        if (code !== 0) {
          if (!res.headersSent) sendJson(res, 500, { error: 'render failed', code, stderr: stderr.slice(-4000) });
          return rm(workdir, { recursive: true, force: true }).catch(() => {});
        }
        const { size } = await stat(outFile);
        res.writeHead(200, {
          ...CORS,
          'content-type': 'video/mp4',
          'content-length': String(size),
          'x-render-duration-ms': String(Date.now() - t0)
        });
        createReadStream(outFile)
          .on('close', () => rm(workdir, { recursive: true, force: true }).catch(() => {}))
          .pipe(res);
      } catch (e) {
        if (!res.headersSent) sendJson(res, 500, { error: String(e?.message || e) });
        rm(workdir, { recursive: true, force: true }).catch(() => {});
      }
    });
  } catch (e) {
    if (workdir) rm(workdir, { recursive: true, force: true }).catch(() => {});
    if (!res.headersSent) sendJson(res, 400, { error: String(e?.message || e) });
  }
});

server.listen(PORT, () => console.log('adforge-render listening on :' + PORT));
