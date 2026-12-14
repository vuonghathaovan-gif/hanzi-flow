import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Plugin Vite tuỳ chỉnh:
 * - Khi dev/preview: phục vụ trực tiếp /hanzi-data/*.json từ node_modules/hanzi-writer-data
 *   và /sample/* từ thư mục sample/ để khởi động tức thì không cần copy hàng nghìn file.
 * - Khi build: sao chép dữ liệu nét chữ và file mẫu vào dist/ để PWA chạy offline hoàn toàn.
 */
function hanziDataPlugin() {
  const hanziDataDir = path.resolve(process.cwd(), 'node_modules/hanzi-writer-data');
  const sampleDir = path.resolve(process.cwd(), 'sample');

  // Hàm middleware phục vụ file tĩnh theo tiền tố URL
  const serveStaticDir = (prefix, baseDir) => (req, res, next) => {
    if (!req.url || !req.url.startsWith(prefix)) return next();
    const rawRel = req.url.slice(prefix.length).split('?')[0];
    const decodedRel = decodeURIComponent(rawRel);
    // Chống path traversal
    const safePath = path.normalize(path.join(baseDir, decodedRel));
    if (!safePath.startsWith(baseDir)) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }
    if (!fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
      res.statusCode = 404;
      res.end('Not Found');
      return;
    }
    const ext = path.extname(safePath).toLowerCase();
    const mime =
      ext === '.json'
        ? 'application/json; charset=utf-8'
        : ext === '.csv'
          ? 'text/csv; charset=utf-8'
          : 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    fs.createReadStream(safePath).pipe(res);
  };

  return {
    name: 'hanzi-data-offline-plugin',
    configureServer(server) {
      server.middlewares.use(serveStaticDir('/hanzi-data/', hanziDataDir));
      server.middlewares.use(serveStaticDir('/sample/', sampleDir));
    },
    configurePreviewServer(server) {
      server.middlewares.use(serveStaticDir('/hanzi-data/', hanziDataDir));
      server.middlewares.use(serveStaticDir('/sample/', sampleDir));
    },
    closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist');
      if (!fs.existsSync(distDir)) return;

      // Sao chép toàn bộ JSON nét chữ (trừ package.json) vào dist/hanzi-data
      const targetHanziDir = path.join(distDir, 'hanzi-data');
      fs.mkdirSync(targetHanziDir, { recursive: true });
      const files = fs.readdirSync(hanziDataDir);
      for (const file of files) {
        if (file.endsWith('.json') && file !== 'package.json') {
          fs.copyFileSync(path.join(hanziDataDir, file), path.join(targetHanziDir, file));
        }
      }

      // Sao chép thư mục sample vào dist/sample
      if (fs.existsSync(sampleDir)) {
        const targetSampleDir = path.join(distDir, 'sample');
        fs.mkdirSync(targetSampleDir, { recursive: true });
        for (const file of fs.readdirSync(sampleDir)) {
          fs.copyFileSync(path.join(sampleDir, file), path.join(targetSampleDir, file));
        }
      }
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [hanziDataPlugin()],
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
