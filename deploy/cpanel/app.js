'use strict';

// Zero-dependency cPanel / Phusion Passenger launcher for LVN Drive (Go static binary).
// Spawns ./lvn-drive-linux-amd64 on a free 127.0.0.1 port and streams all HTTP, SSE & WebDAV traffic.

const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT_DIR = fs.existsSync(path.join(__dirname, 'lvn-drive-linux-amd64'))
  ? __dirname
  : path.resolve(__dirname, '../..');
const BIN_PATH = fs.existsSync(path.join(ROOT_DIR, 'bin', 'lvn-drive-linux-amd64'))
  ? path.join(ROOT_DIR, 'bin', 'lvn-drive-linux-amd64')
  : path.join(ROOT_DIR, 'lvn-drive-linux-amd64');
const LOG_PATH = path.join(ROOT_DIR, 'lvn-drive.log');

let goPort = null;
let goChild = null;
let goReady = false;
let shuttingDown = false;
let startingPromise = null;

function log(msg) {
  const line = `[launcher ${new Date().toISOString()}] ${msg}\n`;
  try {
    fs.appendFileSync(LOG_PATH, line);
  } catch {
    // ignore log write errors
  }
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 18080;
      srv.close(() => resolve(port));
    });
  });
}

function waitForHealth(port, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const probe = () => {
      const req = http.get({ host: '127.0.0.1', port, path: '/health', timeout: 1000 }, (res) => {
        res.resume();
        if (res.statusCode === 200) {
          resolve();
          return;
        }
        retry();
      });
      req.on('error', retry);
      req.on('timeout', () => {
        req.destroy();
        retry();
      });
    };
    const retry = () => {
      if (Date.now() > deadline) {
        reject(new Error('LVN Drive backend did not become healthy in time (check lvn-drive.log)'));
        return;
      }
      setTimeout(probe, 150);
    };
    probe();
  });
}

async function ensureBackendRunning() {
  if (goReady && goChild && !goChild.killed && goPort) return goPort;
  if (startingPromise) return startingPromise;

  startingPromise = (async () => {
    try {
      fs.chmodSync(BIN_PATH, 0o755);
    } catch {
      // ignore if already executable
    }

    const port = await findFreePort();
    goPort = port;
    goReady = false;

    const outFd = fs.openSync(LOG_PATH, 'a');
    const child = spawn(BIN_PATH, [], {
      cwd: ROOT_DIR,
      env: {
        ...process.env,
        BIND_HOST: '127.0.0.1',
        PORT: String(port),
      },
      stdio: ['ignore', outFd, outFd],
    });
    fs.closeSync(outFd);

    goChild = child;
    log(`spawned Go backend pid=${child.pid} on 127.0.0.1:${port}`);

    child.on('exit', (code, signal) => {
      log(`Go backend exited code=${code} signal=${signal}`);
      if (goChild === child) {
        goChild = null;
        goReady = false;
      }
      if (!shuttingDown) {
        setTimeout(() => {
          ensureBackendRunning().catch((err) => log(`restart failed: ${err.message}`));
        }, 2000);
      }
    });

    await waitForHealth(port);
    goReady = true;
    return port;
  })();

  try {
    return await startingPromise;
  } finally {
    startingPromise = null;
  }
}

function cleanup() {
  shuttingDown = true;
  if (goChild && !goChild.killed) {
    try {
      goChild.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
}

process.on('SIGTERM', () => {
  cleanup();
  process.exit(0);
});
process.on('SIGINT', () => {
  cleanup();
  process.exit(0);
});
process.on('exit', cleanup);

// Eagerly boot backend on Passenger startup
ensureBackendRunning().catch((err) => log(`initial boot error: ${err.message}`));

const server = http.createServer(async (req, res) => {
  let port;
  try {
    port = await ensureBackendRunning();
  } catch (err) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
    return;
  }

  const headers = { ...req.headers };
  const clientIP = req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : '';
  if (clientIP) {
    headers['x-forwarded-for'] = headers['x-forwarded-for']
      ? `${headers['x-forwarded-for']}, ${clientIP}`
      : clientIP;
  }
  if (!headers['x-forwarded-proto']) {
    headers['x-forwarded-proto'] = 'https';
  }

  const proxyReq = http.request(
    {
      host: '127.0.0.1',
      port,
      method: req.method,
      path: req.url,
      headers,
    },
    (proxyRes) => {
      // Disable buffering for Server-Sent Events (/api/events)
      const resHeaders = { ...proxyRes.headers };
      if ((req.url || '').startsWith('/api/events')) {
        resHeaders['x-accel-buffering'] = 'no';
        resHeaders['cache-control'] = 'no-cache';
      }
      res.writeHead(proxyRes.statusCode || 502, resHeaders);
      proxyRes.pipe(res);
    }
  );

  // Keep SSE / large WebDAV streams open without idle timeout
  proxyReq.setTimeout(0);
  req.setTimeout(0);
  res.setTimeout(0);

  proxyReq.on('error', (err) => {
    log(`proxy error on ${req.method} ${req.url}: ${err.message}`);
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
    }
    res.end(JSON.stringify({ error: 'backend temporarily unavailable' }));
  });

  req.on('aborted', () => proxyReq.destroy());
  req.pipe(proxyReq);
});

const listenPort = process.env.PORT || 3000;
server.listen(listenPort, () => {
  log(`Passenger HTTP proxy listening on ${listenPort}`);
});
