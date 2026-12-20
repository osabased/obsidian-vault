import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const ID = 'osaskills-update';

function powershellQuote(value) {
  return "'" + value.replaceAll("'", "''") + "'";
}

function xmlEscape(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

export function platformDefinition(root, platform = process.platform, home = os.homedir(), node = process.execPath) {
  const runner = path.join(root, 'runner.mjs');
  if (platform === 'win32') {
    const taskName = ID;
    const wrapper = `Start-Process -FilePath ${powershellQuote(node)} -ArgumentList @(${powershellQuote('"' + runner + '"')}, 'update') -WindowStyle Hidden -Wait -PassThru | ForEach-Object { if ($_.ExitCode -ne 0) { exit $_.ExitCode } }`;
    const encoded = Buffer.from(wrapper, 'utf16le').toString('base64');
    const command = `$ErrorActionPreference='Stop'; $existing = Get-ScheduledTask -TaskName ${powershellQuote(taskName)} -ErrorAction SilentlyContinue; if ($existing -and $existing.Description -ne 'Managed by osaskills') { throw 'A task with this name already exists' }; $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ${powershellQuote('-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ' + encoded)}; Register-ScheduledTask -TaskName ${powershellQuote(taskName)} -Action $action -Trigger (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)) -Principal (New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited) -Settings (New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew) -Description 'Managed by osaskills' -Force`;
    return { kind: 'windows', taskName, command, wrapper };
  }
  if (platform === 'darwin') {
    const label = 'org.osaskills.update';
    const file = path.join(home, 'Library', 'LaunchAgents', label + '.plist');
    const plist = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>${xmlEscape(label)}</string><key>ProgramArguments</key><array><string>${xmlEscape(node)}</string><string>${xmlEscape(runner)}</string><string>update</string></array><key>EnvironmentVariables</key><dict><key>PATH</key><string>${xmlEscape([path.dirname(node), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].join(':'))}</string></dict><key>StartInterval</key><integer>300</integer><key>RunAtLoad</key><true/></dict></plist>\n`;
    return { kind: 'launchd', label, file, plist };
  }
  if (platform === 'linux') {
    const dir = path.join(home, '.config', 'systemd', 'user');
    const service = path.join(dir, ID + '.service');
    const timer = path.join(dir, ID + '.timer');
    const unitEscape = value => value.replaceAll('\\', '\\\\').replaceAll(' ', '\\x20').replaceAll('"', '\\"');
    return { kind: 'systemd', dir, service, timer,
      serviceText: `[Unit]\nDescription=osaskills update\n[Service]\nType=oneshot\nExecStart="${unitEscape(node)}" "${unitEscape(runner)}" update\n`,
      timerText: `[Unit]\nDescription=Run osaskills update every five minutes\n[Timer]\nOnBootSec=1min\nOnUnitActiveSec=5min\nUnit=${ID}.service\n[Install]\nWantedBy=timers.target\n` };
  }
  throw new Error('Unsupported scheduling platform: ' + platform);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', windowsHide: true, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || `${command} failed`);
}

export function schedule(root) {
  const def = platformDefinition(path.resolve(root));
  if (def.kind === 'windows') {
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(def.command, 'utf16le').toString('base64')]);
  } else if (def.kind === 'launchd') {
    fs.mkdirSync(path.dirname(def.file), { recursive: true });
    if (fs.existsSync(def.file)) {
      if (fs.readFileSync(def.file, 'utf8') !== def.plist) throw new Error('Existing launch agent: ' + def.file);
      spawnSync('launchctl', ['unload', def.file]);
    }
    fs.writeFileSync(def.file, def.plist, { mode: 0o600 });
    run('launchctl', ['load', '-w', def.file]);
  } else {
    fs.mkdirSync(def.dir, { recursive: true });
    for (const [file, text] of [[def.service, def.serviceText], [def.timer, def.timerText]]) {
      if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') !== text) throw new Error('Existing unit: ' + file);
    }
    fs.writeFileSync(def.service, def.serviceText, { mode: 0o600 });
    fs.writeFileSync(def.timer, def.timerText, { mode: 0o600 });
    run('systemctl', ['--user', 'daemon-reload']);
    run('systemctl', ['--user', 'enable', '--now', ID + '.timer']);
  }
}

export function unschedule(root) {
  const def = platformDefinition(path.resolve(root));
  if (def.kind === 'windows') {
    const command = `$ErrorActionPreference='Stop'; $existing = Get-ScheduledTask -TaskName ${powershellQuote(def.taskName)} -ErrorAction SilentlyContinue; if ($existing -and $existing.Description -eq 'Managed by osaskills') { Unregister-ScheduledTask -TaskName ${powershellQuote(def.taskName)} -Confirm:$false }`;
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, stdio: 'ignore' });
  } else if (def.kind === 'launchd') {
    if (fs.readFileSync(def.file, 'utf8') !== def.plist) throw new Error('Unknown launch agent');
    run('launchctl', ['unload', '-w', def.file], { stdio: 'ignore' });
    fs.rmSync(def.file, { force: true });
  } else {
    if (fs.readFileSync(def.service, 'utf8') !== def.serviceText || fs.readFileSync(def.timer, 'utf8') !== def.timerText) throw new Error('Unknown unit');
    run('systemctl', ['--user', 'disable', '--now', ID + '.timer'], { stdio: 'ignore' });
    fs.rmSync(def.service, { force: true });
    fs.rmSync(def.timer, { force: true });
    run('systemctl', ['--user', 'daemon-reload']);
  }
}

export function notify(message) {
  const title = 'osaskills update failed';
  if (process.platform === 'win32') {
    const script = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show(${powershellQuote(message)}, ${powershellQuote(title)}) | Out-Null`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, timeout: 30000 });
  } else if (process.platform === 'darwin') {
    run('osascript', ['-e', `display notification ${JSON.stringify(message)} with title ${JSON.stringify(title)}`], { stdio: 'ignore' });
  } else {
    run('notify-send', [title, message], { stdio: 'ignore' });
  }
}

export { ID };
