// Builds the Windows package of the Reactor: one self-contained reactor.mjs (no npm install needed on the VPS)
// plus the installer and helpers from reactor-windows/, zipped as dist/ns-trade-reactor.zip.
//   npm run pack:reactor
import { build } from 'esbuild';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const engine = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(engine, '../..');
const name = 'ns-trade-reactor';
const out = join(repo, 'dist', name);

export const BANNER = [
  "import { createRequire as __cr } from 'node:module';",
  "import { fileURLToPath as __fu } from 'node:url';",
  "import { dirname as __dn } from 'node:path';",
  'const require = __cr(import.meta.url);',
  'const __filename = __fu(import.meta.url);',
  'const __dirname = __dn(__filename);',
].join(' ');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [join(engine, 'src/reaction/main.ts')],
  outfile: join(out, 'reactor.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  minify: false,
  legalComments: 'none',
  logLevel: 'warning',
  // Some libraries inside are written for the older Node module style and expect require, __filename and __dirname.
  banner: { js: BANNER },
});

// Windows files get Windows line endings.
for (const file of readdirSync(join(engine, 'reactor-windows'))) {
  const text = readFileSync(join(engine, 'reactor-windows', file), 'utf8').replace(/\r?\n/g, '\r\n');
  writeFileSync(join(out, file), text);
}

// A plain zip (deflate), so Windows can open it with a right-click → Extract All.
function zip(dir, prefix) {
  const files = readdirSync(dir).filter((f) => statSync(join(dir, f)).isFile());
  const locals = [];
  const centrals = [];
  let offset = 0;
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const file of files) {
    const data = readFileSync(join(dir, file));
    const packed = deflateRawSync(data, { level: 9 });
    const path = Buffer.from(`${prefix}/${file}`);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt16LE(time, 10); local.writeUInt16LE(date, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(path.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10); central.writeUInt16LE(time, 12); central.writeUInt16LE(date, 14); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(path.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, path, packed);
    centrals.push(central, path);
    offset += local.length + path.length + packed.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const archive = join(repo, 'dist', `${name}.zip`);
writeFileSync(archive, zip(out, name));
console.log(`Built ${archive} (${Math.round(statSync(archive).size / 1024)} KB)`);
