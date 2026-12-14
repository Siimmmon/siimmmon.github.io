const { buildSync } = require('esbuild');
const fs = require('node:fs');
fs.mkdirSync('wwwroot', { recursive: true });
for (const demo of [true, false]) {
  const outfile = demo ? 'demo.js' : 'wwwroot/app.js';
  buildSync({
    entryPoints: ['app.jsx'], bundle: true, minify: true, outfile,
    define: { DEMO: String(demo), 'process.env.NODE_ENV': '"production"' },
    legalComments: 'eof', charset: 'ascii'
  });
}
fs.copyFileSync('style.css', 'wwwroot/style.css');
const html = fs.readFileSync('index.html', 'utf8');
fs.writeFileSync('wwwroot/index.html', html.replace('demo.js', 'app.js').replace(' · Demo', ''));