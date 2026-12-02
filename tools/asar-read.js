#!/usr/bin/env node
// Minimal ASAR reader: list or extract files from app.asar without electron.
const fs = require('fs');
const path = require('path');

const ASAR = process.argv[2];
const MODE = process.argv[3]; // list | cat | extract
const ARG = process.argv[4];

function readHeader(archivePath) {
  const fd = fs.openSync(archivePath, 'r');
  const head = Buffer.alloc(16);
  fs.readSync(fd, head, 0, 16, 0);
  const a = head.readUInt32LE(0);
  const b = head.readUInt32LE(4);
  const c = head.readUInt32LE(8);
  const d = head.readUInt32LE(12);
  // common layout: 4, headerPickleSize, jsonLen, jsonLen
  const jsonLen = d;
  const jsonBuf = Buffer.alloc(jsonLen);
  fs.readSync(fd, jsonBuf, 0, jsonLen, 16);
  fs.closeSync(fd);
  const json = JSON.parse(jsonBuf.toString('utf8'));
  const dataOffset = 16 + Math.ceil(jsonLen / 4) * 4;
  return { json, dataOffset, prefix: [a, b, c, d] };
}

function walk(node, prefix, out) {
  if (!node) return;
  if (node.files) {
    for (const [name, child] of Object.entries(node.files)) {
      walk(child, prefix ? prefix + '/' + name : name, out);
    }
  } else if (node.link) {
    out.push({ path: prefix, link: node.link });
  } else {
    out.push({ path: prefix, size: node.size, offset: node.offset, unpacked: node.unpacked });
  }
}

const { json, dataOffset, prefix } = readHeader(ASAR);

if (MODE === 'header') {
  console.log('prefix uint32s:', prefix, 'dataOffset:', dataOffset);
  process.exit(0);
}

const entries = [];
walk(json, '', entries);

if (MODE === 'list') {
  const re = ARG ? new RegExp(ARG) : null;
  for (const e of entries) if (!re || re.test(e.path)) console.log(e.unpacked ? 'U ' : '  ', (e.size ?? '').toString().padStart(9), e.path, e.link ? '->' + e.link : '');
  process.exit(0);
}

if (MODE === 'cat') {
  const e = entries.find((x) => x.path === ARG);
  if (!e) { console.error('not found'); process.exit(1); }
  const fd = fs.openSync(ASAR, 'r');
  const buf = Buffer.alloc(e.size);
  fs.readSync(fd, buf, 0, e.size, dataOffset + Number(e.offset));
  fs.closeSync(fd);
  process.stdout.write(buf);
  process.exit(0);
}

if (MODE === 'extract') {
  const re = new RegExp(ARG);
  const outDir = process.argv[5];
  const fd = fs.openSync(ASAR, 'r');
  let n = 0;
  for (const e of entries) {
    if (!re.test(e.path) || e.link || e.unpacked) continue;
    const dest = path.join(outDir, e.path);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const buf = Buffer.alloc(e.size);
    fs.readSync(fd, buf, 0, e.size, dataOffset + Number(e.offset));
    fs.writeFileSync(dest, buf);
    n++;
  }
  fs.closeSync(fd);
  console.error('extracted', n, 'files');
  process.exit(0);
}
