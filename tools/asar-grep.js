#!/usr/bin/env node
// Bounded literal search inside an ASAR archive.
// usage: node asar-grep.js <asar> <pathRegex> <literal> [maxHits]
const fs = require('fs');
const ASAR = process.argv[2];
const PATH_RE = new RegExp(process.argv[3]);
const NEEDLE = process.argv[4];
const MAX = Number(process.argv[5] || 20);

function readHeader(p) {
  const fd = fs.openSync(p, 'r');
  const head = Buffer.alloc(16);
  fs.readSync(fd, head, 0, 16, 0);
  const jsonLen = head.readUInt32LE(12);
  const buf = Buffer.alloc(jsonLen);
  fs.readSync(fd, buf, 0, jsonLen, 16);
  fs.closeSync(fd);
  return { json: JSON.parse(buf.toString('utf8')), dataOffset: 16 + Math.ceil(jsonLen / 4) * 4 };
}
function walk(node, prefix, out) {
  if (!node) return;
  if (node.files) { for (const [n, c] of Object.entries(node.files)) walk(c, prefix ? prefix + '/' + n : n, out); }
  else if (!node.link) out.push({ path: prefix, size: node.size, offset: node.offset, unpacked: node.unpacked });
}
const { json, dataOffset } = readHeader(ASAR);
const entries = [];
walk(json, '', entries);
const fd = fs.openSync(ASAR, 'r');
let hits = 0;
for (const e of entries) {
  if (e.unpacked || !PATH_RE.test(e.path)) continue;
  if (e.size > 400000) continue;
  const buf = Buffer.alloc(e.size);
  fs.readSync(fd, buf, 0, e.size, dataOffset + Number(e.offset));
  const text = buf.toString('utf8');
  if (!text.includes(NEEDLE)) continue;
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    if (hits < MAX && line.includes(NEEDLE)) {
      hits++;
      console.log(e.path + ':' + (i + 1) + ': ' + line.trim().slice(0, 220));
    }
  });
  if (hits >= MAX) break;
}
fs.closeSync(fd);
console.error('hits:', hits);
