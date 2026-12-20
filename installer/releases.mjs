import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const required = {
  osaskills: ['.claude-plugin/plugin.json'],
  'obsidian-vault': ['tools/search.mjs', 'hooks/codex.mjs', 'mcp/launch.mjs'],
};

function git(args, cwd) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' } });
  if (result.error || result.status !== 0) throw new Error(`git ${args[0]} failed: ${result.error?.message ?? result.stderr.trim()}`);
  return result.stdout.trim();
}

export function stage(root, name, url) {
  if (!Object.hasOwn(required, name)) throw new Error(`Unsupported release: ${name}`);
  const sha = git(['ls-remote', url, 'refs/heads/main']).split(/\s+/)[0];
  if (!/^[0-9a-f]{40}$/i.test(sha ?? '')) throw new Error('Could not resolve main without authentication');
  const dir = path.resolve(root, 'releases', name, sha);
  if (fs.existsSync(dir)) return { sha, dir };
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const temp = fs.mkdtempSync(path.join(path.dirname(dir), '.stage-'));
  try {
    const checkout = path.join(temp, 'checkout');
    git(['clone', '--depth', '1', '--branch', 'main', '--single-branch', url, checkout]);
    if (git(['rev-parse', 'HEAD'], checkout) !== sha) throw new Error('main changed during staging');
    for (const file of required[name]) if (!fs.statSync(path.join(checkout, file), { throwIfNoEntry: false })?.isFile()) throw new Error(`Missing release file: ${file}`);
    function checkLinks(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === '.git') continue;
        const file = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) throw new Error('Unexpected release symlink: ' + file);
        if (entry.isDirectory()) checkLinks(file);
      }
    }
    checkLinks(checkout);
    const skillsRoot = path.join(checkout, name === 'osaskills' ? 'skills' : '.claude/skills');
    let count = 0;
    for (const entry of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
      const skillPath = path.join(skillsRoot, entry.name, 'SKILL.md');
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const skill = fs.readFileSync(skillPath, 'utf8');
      count++;
      if (!/^---\s*\r?\n[\s\S]*?^name:\s*[^\r\n]+\s*$/m.test(skill)) throw new Error(`Invalid skill frontmatter: ${skillPath}`);
    }
    if (!count) throw new Error('No skills in release');
    const plugin = JSON.parse(fs.readFileSync(path.join(checkout, '.claude-plugin', 'plugin.json'), 'utf8'));
    if (plugin.name !== name) throw new Error('Invalid plugin name');
    for (const file of required[name].filter(f => f.endsWith('.mjs'))) {
      const check = spawnSync(process.execPath, ['--check', path.join(checkout, file)], { stdio: 'pipe', timeout: 15_000, windowsHide: true });
      if (check.error || check.status !== 0) throw new Error(`Syntax error: ${file}`);
    }
    fs.renameSync(checkout, dir);
    return { sha, dir };
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}
