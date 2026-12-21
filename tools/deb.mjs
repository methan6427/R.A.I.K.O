// Writes a .deb without dpkg, so it can be built on any system. Linux Mint, Ubuntu and
// Debian install one with a double-click.
//
// A .deb is an `ar` archive of three files: a format number, control.tar.gz (what the
// package is) and data.tar.gz (its files).

import { gzipSync } from 'node:zlib';

/**
 * @param {object} deb
 * @param {Record<string, string>} deb.control  the fields of the control file
 * @param {Record<string, string>} [deb.scripts]  maintainer scripts by name, such as prerm
 * @param {{ path: string, body: Buffer | string, mode?: number }[]} deb.files  paths like usr/bin/x
 * @param {Date} [deb.date]
 */
export function buildDeb({ control, scripts = {}, files, date = new Date() }) {
  const seconds = Math.floor(date.getTime() / 1000);
  const size = files.reduce((sum, file) => sum + Buffer.byteLength(file.body), 0);
  const { Description, ...fields } = control;
  const controlFile = [
    ...Object.entries({ ...fields, 'Installed-Size': Math.ceil(size / 1024), Description }),
  ].map(([key, value]) => `${key}: ${value}\n`).join('');

  return ar(
    [
      { name: 'debian-binary', body: Buffer.from('2.0\n') },
      {
        name: 'control.tar.gz',
        body: tarGz(
          [
            { path: 'control', body: controlFile },
            ...Object.entries(scripts).map(([path, body]) => ({ path, body, mode: 0o755 })),
          ],
          seconds,
        ),
      },
      { name: 'data.tar.gz', body: tarGz(files, seconds) },
    ],
    seconds,
  );
}

function ar(members, seconds) {
  const parts = [Buffer.from('!<arch>\n')];
  for (const { name, body } of members) {
    const header =
      name.padEnd(16) + String(seconds).padEnd(12) + '0'.padEnd(6) + '0'.padEnd(6) + '100644'.padEnd(8) +
      String(body.length).padEnd(10) + '`\n';
    parts.push(Buffer.from(header, 'latin1'), body);
    if (body.length % 2) parts.push(Buffer.from('\n'));
  }
  return Buffer.concat(parts);
}

function tarGz(files, seconds) {
  const folders = new Set(['./']);
  for (const { path } of files) {
    const names = path.split('/').slice(0, -1);
    names.forEach((_, i) => folders.add(`./${names.slice(0, i + 1).join('/')}/`));
  }
  const parts = [...folders].map((path) => tarHeader({ path, size: 0, mode: 0o755, type: '5', seconds }));
  for (const { path, body, mode = 0o644 } of files) {
    const bytes = Buffer.from(body);
    parts.push(tarHeader({ path: `./${path}`, size: bytes.length, mode, type: '0', seconds }), bytes);
    parts.push(Buffer.alloc((512 - (bytes.length % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(parts), { level: 9 });
}

function tarHeader({ path, size, mode, type, seconds }) {
  if (Buffer.byteLength(path) > 100) throw new Error(`Path too long for a .deb: ${path}`);
  const header = Buffer.alloc(512);
  const octal = (value, length) => `${value.toString(8).padStart(length - 1, '0')}\0`;
  header.write(path, 0);
  header.write(octal(mode, 8), 100);
  header.write(octal(0, 8), 108); // root
  header.write(octal(0, 8), 116);
  header.write(octal(size, 12), 124);
  header.write(octal(seconds, 12), 136);
  header.write('        ', 148); // the checksum counts as spaces while it is worked out
  header.write(type, 156);
  header.write('ustar\u000000', 257, 'latin1');
  header.write('root', 265);
  header.write('root', 297);
  const sum = header.reduce((total, byte) => total + byte, 0);
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return header;
}
