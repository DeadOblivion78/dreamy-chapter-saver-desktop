'use strict';
// Makes the small update out of a finished build: the very app.asar that the
// installers carry, compressed, plus app-update.json (see lib/code-update.js).
//   node scripts/code-package.js dist/win-unpacked/resources/app.asar dist
const fs = require('node:fs');
const path = require('node:path');
const {gzipSync} = require('node:zlib');
const {createHash} = require('node:crypto');
const asar = require('@electron/asar');

function packCode(file, outDir) {
 if (fs.existsSync(`${file}.unpacked`)) throw Error('This build keeps files outside app.asar; a small update would leave them behind.');
 const {version} = JSON.parse(asar.extractFile(file, 'package.json').toString('utf8'));
 // Same rule as boot.js.
 const boot = asar.extractFile(file, 'boot.js').toString('utf8').replace(/\r\n/g, '\n');
 const electron = require('electron/package.json').version;
 const code = fs.readFileSync(file);
 const packed = gzipSync(code, {level: 9});
 const manifest = {
  version,
  shell: `${electron}-${createHash('sha256').update(boot).digest('hex').slice(0, 16)}`,
  sha512: createHash('sha512').update(code).digest('hex'),
  size: packed.length,
  codeSize: code.length
 };
 fs.mkdirSync(outDir, {recursive: true});
 fs.writeFileSync(path.join(outDir, `Dreamy-Chapter-Saver-${version}-code.asar.gz`), packed);
 fs.writeFileSync(path.join(outDir, 'app-update.json'), JSON.stringify(manifest, null, 1));
 return manifest;
}

module.exports = {packCode};
if (require.main === module) {
 const [file, outDir] = process.argv.slice(2);
 const manifest = packCode(file, outDir);
 console.log(`Small update for ${manifest.version}: ${(manifest.size / 1048576).toFixed(2)} MB (shell ${manifest.shell})`);
}
