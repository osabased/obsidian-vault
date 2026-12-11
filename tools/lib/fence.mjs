import crypto from 'node:crypto';

// Text from outside the vault (a saved web page, a part's name and scripts from a downloaded model) goes inside a fence
// the agent is told holds data. The fence's tag ends in a name drawn for each call, which no source saved earlier can
// know, so the text can't close it. A saved-source tag spelled in the text is defused besides, so it can't pass for the
// vault's either. Folded as a model might read it (NFKC, format characters dropped), text can show tags its raw form
// hides; only then is the folded text served, since folding changes facts such as 10⁶ and breaks joined emoji and scripts.
const TAG = /<(?=\s*\/?\s*saved[\W_]*source)/giu;
const tags = text => text.match(TAG)?.length ?? 0;
export const defused = text => {
  const folded = text.normalize('NFKC').replace(/\p{Cf}/gu, '');
  return (tags(folded) > tags(text) ? folded : text).replace(TAG, '&lt;');
};
export const fenceName = () => `saved-source-${crypto.randomBytes(4).toString('hex')}`;
export const fenced = (text, fence) => `<${fence}>\n${defused(text)}\n</${fence}>`;
