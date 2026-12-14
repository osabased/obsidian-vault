import os from 'node:os';
import { spawn } from 'node:child_process';
import { toolsPath, logError } from '../../lib/vault.mjs';

// Started in the temp folder, as a process's folder on Windows can't be removed or renamed while it runs.
export function launch() {
  const child = spawn(process.execPath, [toolsPath('refresh.mjs'), '--radar'], { cwd: os.tmpdir(), detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', e => logError('radar', e));
  child.unref();
}
