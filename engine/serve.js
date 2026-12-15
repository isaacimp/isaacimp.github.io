const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const distDir = path.join(root, 'dist');
const port = Number(process.env.PORT) || 8000;

const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.xml': 'application/xml', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain', '.md': 'text/markdown; charset=utf-8', '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp',
  '.dmg': 'application/x-apple-diskimage'
};

const build = () => spawnSync(process.execPath, [path.join(__dirname, 'build.js')], { stdio: 'inherit' });
build();

let timer;
for (const dir of ['content', 'theme', 'public', 'engine', 'library', 'reading']) {
  fs.watch(path.join(root, dir), { recursive: true }, (_, filename) => {
    if (dir === 'engine' && filename === 'serve.js') return;
    clearTimeout(timer);
    timer = setTimeout(build, 200);
  });
}

http.createServer((request, response) => {
  const [rawPath, query] = request.url.split('?');
  let urlPath;
  try {
    urlPath = decodeURIComponent(rawPath);
  } catch {
    response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return response.end('Bad Request');
  }
  const resolved = path.resolve(distDir, '.' + urlPath);
  const inside = resolved === distDir || resolved.startsWith(distDir + path.sep);
  if (inside && !urlPath.endsWith('/') && fs.existsSync(resolved) && fs.statSync(resolved).isDirectory() && fs.existsSync(path.join(resolved, 'index.html'))) {
    const location = `${rawPath}/${query ? `?${query}` : ''}`;
    response.writeHead(301, { Location: location });
    return response.end();
  }
  const file = urlPath.endsWith('/') ? path.join(resolved, 'index.html') : resolved;
  const missing = !inside || !fs.existsSync(file) || fs.statSync(file).isDirectory();
  if (missing) {
    const notFound = path.join(distDir, '404.html');
    response.writeHead(404, { 'Content-Type': types['.html'] });
    return response.end(fs.existsSync(notFound) ? fs.readFileSync(notFound) : 'Not found');
  }
  response.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(response);
}).listen(port, () => console.log(`http://localhost:${port}`));
