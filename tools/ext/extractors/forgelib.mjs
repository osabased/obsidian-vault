import fs from 'node:fs';
import zlib from 'node:zlib';

// Reads a .forgelib, a shared library of VFX projects (its META names the plugin version that wrote it): "FVB1", a u32 chunk count, then chunks of a
// 4-letter tag, a u32 length and the payload, all little-endian. META and PACK (the index) are zstd JSON; each BLOB
// holds one asset's data, which is left unread, so a row gives an asset's settings from the index and its blob's hash.
export const kinds = ['catalog'];
export const extensions = ['.forgelib'];
export const version = '2';

export async function extract(file) {
  return rowsFrom(fs.readFileSync(file));
}

export function chunksOf(buf) {
  if (buf.length < 8 || buf.toString('latin1', 0, 4) !== 'FVB1') throw new Error("it doesn't start with FVB1");
  const count = buf.readUInt32LE(4);
  const chunks = [];
  let at = 8;
  for (let i = 0; i < count; i++) {
    if (at + 8 > buf.length) throw new Error(`it ends before chunk ${i + 1} of ${count}`);
    const tag = buf.toString('latin1', at, at + 4);
    const len = buf.readUInt32LE(at + 4);
    if (at + 8 + len > buf.length) throw new Error(`its ${tag} chunk runs past the end of the file`);
    chunks.push({ tag, data: buf.subarray(at + 8, at + 8 + len) });
    at += 8 + len;
  }
  return chunks;
}

export function rowsFrom(buf) {
  const chunks = chunksOf(buf);
  if (typeof zlib.zstdDecompressSync !== 'function') throw new Error(`it needs a Node whose node:zlib has zstd; this one is ${process.version}`);
  const json = tag => {
    const c = chunks.find(x => x.tag === tag);
    if (!c) throw new Error(`it has no ${tag} chunk`);
    return JSON.parse(zlib.zstdDecompressSync(c.data).toString('utf8'));
  };
  const index = json('PACK');
  const meta = json('META');
  const name = index.name ?? meta.name ?? '';
  const creator = typeof index.authors?.[0] === 'string' ? index.authors[0].toLowerCase() : null;
  const rows = [];
  const walk = (folder, at) => {
    for (const a of folder?.assets ?? []) {
      const { blob, library_hash, ...props } = a.data ?? {};
      rows.push({
        creator, file_class: 'effect', part_group: 'effect', part_class: `forgelib:${a.type}`, name: a.name ?? '', path: at,
        props, derived: blob ? { blob_sha256: blob } : undefined,
      });
    }
    for (const f of folder?.folders ?? []) walk(f, `${at}/${f.name}`);
  };
  walk(index.root, name);
  // Each asset carries saved_at, in seconds, so the newest is when the library was last saved; a 0 dates nothing.
  const saved = rows.map(r => r.props.saved_at).filter(s => Number.isFinite(s) && s > 0);
  return { kind: 'catalog', rows, made: saved.length ? new Date(Math.max(...saved) * 1000).toISOString() : undefined };
}
