import { stripTldr } from './tldr.mjs';
import { markHash } from './digest.mjs';

// The page as sessions read it, its TL;DR block (which the build rewrites) taken out, and the hash a mark stores of it.
export const pageText = body => stripTldr(body).body.replace(/^[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
export const pageHash = body => markHash(pageText(body));
