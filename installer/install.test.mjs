import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vault user '));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_COUNT: '0' };
  for (const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_PREFIX']) delete env[k];
  function exec(cwd, exe, args, ok = true) {
    const r = spawnSync(exe, args, { cwd, env, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status === 0, ok, r.stderr + r.stdout);
    return r.stdout;
  }
  const save = (file, data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
  };
  const git = (cwd, ...args) => exec(cwd, 'git', ['-c','user.name=Test','-c','user.email=test@example.org', ...args]);
  const repos = ['obsidian-vault', 'osaskills'].map((name, i) => {
    const root = path.join(home, name);
    git(home, 'init', '-b', 'main', root);
    env['GIT_CONFIG_KEY_' + i] = 'url.' + pathToFileURL(root).href + '.insteadOf';
    env['GIT_CONFIG_VALUE_' + i] = 'https://github.com/osabased/' + name + '.git';
    save(path.join(root, '.claude-plugin/plugin.json'), JSON.stringify({ name }));
    if (!i) {
      save(path.join(root, 'vault.config.json'), '{}');
      for (const file of ['tools/search.mjs','hooks/codex.mjs','mcp/launch.mjs','hooks/live.mjs'])
        save(path.join(root, file), '// installedCopy');
    }
    const dir = path.join(root, i ? 'skills' : '.claude/skills');
    function publish(body) {
      save(path.join(dir, name, 'SKILL.md'), '---\nname: ' + name + '\n---\n' + body);
      git(root, 'add', '.');
      git(root, 'commit', '-m', body);
    }
    publish('first');
    return { root, dir, publish };
  });
  env.GIT_CONFIG_COUNT = '2';
  const run = (args, ok) => exec(home, process.execPath, [path.join(import.meta.dirname, 'runner.mjs'), ...args], ok);
  const file = name => path.join(home, '.agents/skills', name, 'SKILL.md');
  return { home, run, file, save, repos };
}

test('vault-only default works without access to the skills repository', t => {
  const { home, run, file, repos } = fixture(t);
  fs.renameSync(repos[1].root, path.join(home, 'unavailable'));
  run(['install', '--manual']);
  assert.ok(fs.existsSync(file('obsidian-vault')));
  assert.ok(!fs.existsSync(file('osaskills')));
});

test('skills alone create no vault', t => {
  const { home, run, file } = fixture(t);
  run(['install','--only','skills','--manual']);
  assert.ok(fs.existsSync(file('osaskills')));
  assert.ok(!fs.existsSync(path.join(home, 'vaults')));
});

test('both collections migrate, update, roll back and resume without touching notes or settings', t => {
  const { home, run, file, save, repos: [vault, skills] } = fixture(t);
  const note = path.join(vault.root, 'wiki/personal.md');
  const settings = path.join(vault.root, 'vault.local.json');
  save(note, 'private');
  save(settings, '{"rules":false}');
  const link = path.dirname(file('osaskills'));
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(path.join(skills.dir, 'osaskills'), link, process.platform === 'win32' ? 'junction' : 'dir');
  const install = ['install','--only','both','--vault',vault.root,'--from',skills.root,'--manual','--antigravity'];
  run(install);
  run(install);
  const current = () => fs.readFileSync(file('osaskills'), 'utf8');
  const marker = () => fs.readFileSync(path.join(vault.root, '.live/managed'), 'utf8');
  const first = marker();
  save(path.join(skills.dir, 'osaskills/SKILL.md'), 'local only');
  assert.match(current(), /first/);
  skills.publish('second');
  run(['update']);
  assert.match(current(), /second/);
  run(['rollback']);
  run(['update']);
  assert.match(current(), /first/);
  run(['resume']);
  assert.match(current(), /second/);
  assert.equal(marker(), first);
  assert.equal(fs.readFileSync(note, 'utf8'), 'private');
  assert.equal(fs.readFileSync(settings, 'utf8'), '{"rules":false}');
  const entries = JSON.parse(fs.readFileSync(path.join(home, '.gemini/config/skills.json'))).entries;
  assert.equal(entries.length, 2);
});

test('foreign skill folder blocks activation before other links change', t => {
  const { run, save, file } = fixture(t);
  save(file('osaskills'), 'mine');
  run(['install','--only','both','--manual'], false);
  assert.equal(fs.readFileSync(file('osaskills'), 'utf8'), 'mine');
  assert.ok(!fs.existsSync(file('obsidian-vault')));
});
