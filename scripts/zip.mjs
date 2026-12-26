/**
 * Truncador — dependency-free ZIP writer (scripts/zip.mjs)
 *
 * Store-method (no compression) ZIP archiver built on node:zlib's crc32.
 * `createZip(entries)` takes [{ name, data }] and returns a Buffer holding
 * a spec-conformant .zip/.xpi file. Used by both build scripts so release
 * packaging needs zero npm dependencies.
 */

import { readdir, stat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { crc32 } from "node:zlib";

function dosDateTime(date = new Date()) {
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

// Buffers expose writeUInt*LE (little-endian), not DataView's setUint*.
function u16(buf, offset, value) { buf.writeUInt16LE(value & 0xffff, offset); }
function u32(buf, offset, value) { buf.writeUInt32LE(value >>> 0, offset); }

/** Build a ZIP archive Buffer from [{ name, data: Buffer|string }]. */
export function createZip(entries) {
  const { time, date } = dosDateTime();
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, "utf8");
    const sum = crc32(data);

    // Local file header (30 bytes + name + data), store method.
    const local = Buffer.alloc(30 + nameBuf.length + data.length);
    u32(local, 0, 0x04034b50);           // local file header signature
    u16(local, 4, 20);                   // version needed: 2.0
    u16(local, 6, 0x0800);               // flags: UTF-8 names
    u16(local, 8, 0);                    // method: store
    u16(local, 10, time);
    u16(local, 12, date);
    u32(local, 14, sum);
    u32(local, 18, data.length);         // compressed size
    u32(local, 22, data.length);         // uncompressed size
    u16(local, 26, nameBuf.length);
    u16(local, 28, 0);                   // extra length
    nameBuf.copy(local, 30);
    data.copy(local, 30 + nameBuf.length);
    locals.push(local);

    // Central directory record (46 bytes + name).
    const central = Buffer.alloc(46 + nameBuf.length);
    u32(central, 0, 0x02014b50);         // central directory signature
    u16(central, 4, 20);                 // version made by
    u16(central, 6, 20);                 // version needed
    u16(central, 8, 0x0800);             // flags: UTF-8 names
    u16(central, 10, 0);                 // method: store
    u16(central, 12, time);
    u16(central, 14, date);
    u32(central, 16, sum);
    u32(central, 20, data.length);
    u32(central, 24, data.length);
    u16(central, 28, nameBuf.length);
    u16(central, 30, 0);                 // extra length
    u16(central, 32, 0);                 // comment length
    u16(central, 34, 0);                 // disk number start
    u16(central, 36, 0);                 // internal attributes
    u32(central, 38, 0);                 // external attributes
    u32(central, 42, offset);            // local header offset
    nameBuf.copy(central, 46);
    centrals.push(central);

    offset += local.length;
  }

  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  u32(end, 0, 0x06054b50);               // end-of-central-directory signature
  u16(end, 8, entries.length);           // entries on this disk
  u16(end, 10, entries.length);          // total entries
  u32(end, 12, centralSize);
  u32(end, 16, offset);                  // central directory offset

  return Buffer.concat([...locals, ...centrals, end]);
}

/** Recursively list files under `dir` as [{ name (posix rel path), absPath }]. */
export async function listFiles(dir, prefix = "") {
  const out = [];
  for (const name of (await readdir(dir)).sort()) {
    const abs = join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    const s = await stat(abs);
    if (s.isDirectory()) out.push(...(await listFiles(abs, rel)));
    else out.push({ name: rel, absPath: abs });
  }
  return out;
}

/** Read every file under `dir` into [{ name, data }] for createZip(). */
export async function collectFiles(dir) {
  const files = await listFiles(dir);
  return Promise.all(files.map(async (f) => ({ name: f.name, data: await readFile(f.absPath) })));
}