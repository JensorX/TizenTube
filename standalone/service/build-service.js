const ncc = require('@vercel/ncc');
const fs = require('fs');
const path = require('path');

const runtimeCompatBanner = [
    '/* Tizen 9/10 service runtime: provide the CommonJS globals the ncc runtime expects */',
    "if (typeof __dirname === 'undefined') { try { global.__dirname = process.cwd(); } catch (e) { global.__dirname = '.'; } }",
    "if (typeof __filename === 'undefined') { global.__filename = __dirname + '/index.js'; }",
    "if (typeof module === 'undefined') { global.module = { exports: {} }; }",
    "if (typeof exports === 'undefined') { global.exports = module.exports; }",
    ''
].join('\n');

async function build() {
    const { code } = await ncc(path.join(__dirname, 'transpiled', 'index.js'), {
        minify: false
    });

    const fixedCode = code.replace(
        /if\s*\(\/.*?\/i?\.exec\(urlStr\)\)\s*\{\s*urlStr\s*=\s*new\s+URL\(urlStr\)\.toString\(\);\s*\}/g,
        ''
    ).replace(
        /(method:\s*request\.method,)/,
        "$1 maxHeaderSize: 5*1024*1024,"
    );

    const outDir = path.join(__dirname, 'dist');
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir);

    fs.writeFileSync(path.join(outDir, 'index.js'), runtimeCompatBanner + fixedCode);
    fs.copyFileSync(
        path.join(__dirname, '..', '..', 'dist', 'standalonePreload.js'),
        path.join(outDir, 'standalonePreload.js')
    );
    fs.rmSync(path.join(__dirname, 'transpiled'), { recursive: true, force: true });
}

build();