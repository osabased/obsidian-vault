import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { creatorOf } from './roblox.mjs';

// Reads a Roblox animation saved as .rbxanim: base64 of zlib-deflated JSON {t, kfs: [{t, kf: {joint: CFrame}}]}, where t
// is the length in seconds and each CFrame is 12 numbers. The file is one animation, so it gives one row.
export const kinds = ['catalog'];
export const extensions = ['.rbxanim'];
export const version = '1';

export async function extract(file) {
  return rowsFrom(file, fs.readFileSync(file, 'utf8'));
}

export function rowsFrom(file, text) {
  let anim;
  try {
    anim = JSON.parse(zlib.inflateSync(Buffer.from(text.trim(), 'base64')).toString('utf8'));
  } catch (e) {
    throw new Error(`it isn't base64 of zlib-deflated JSON (${e.message})`);
  }
  if (!anim || !Array.isArray(anim.kfs) || typeof anim.t !== 'number') throw new Error('its JSON has no length t and keyframe list kfs');
  const joints = new Set(anim.kfs.flatMap(k => Object.keys(k?.kf ?? {})));
  const name = path.basename(file, path.extname(file));
  return {
    kind: 'catalog',
    rows: [{
      creator: creatorOf(file, []), file_class: 'animation', part_group: 'animation', part_class: 'rbxanim', name,
      derived: {
        keyframes: anim.kfs.length, length: Math.round(anim.t * 1e6) / 1e6,
        poses: anim.kfs.reduce((s, k) => s + Object.keys(k?.kf ?? {}).length, 0), pose_names: [...joints].slice(0, 40),
      },
    }],
  };
}
