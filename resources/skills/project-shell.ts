import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A shell for the skills' tests: runs a command a skill file teaches the way an agent would run it, in bash, so the
 * test checks what the command really leaves in the project folder.
 */

/** Where Git for Windows puts its bash by default. */
const GIT_BASH = 'C:\\Program Files\\Git\\bin\\bash.exe';

/**
 * Bash as the agents run it: Git for Windows' own on Windows (the `bash` on PATH may be another one there), found
 * beside git when it is not in its default place; the system's elsewhere.
 */
function findBash(): string {
  if (process.platform !== 'win32') return 'bash';
  if (existsSync(GIT_BASH)) return GIT_BASH;
  const gitRoot = join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '..', '..', '..');
  const bundled = join(gitRoot, 'bin', 'bash.exe');
  return existsSync(bundled) ? bundled : 'bash';
}

/**
 * Runs a script in the project folder, as an agent's shell would, and gives back what it printed, one line each.
 * `variables` are set in the shell's environment, the way Grillo hands an agent its `GRILLO_AGENT_ID`: their values
 * are never written into the script's text. A variable given as undefined is taken out of the shell's environment, so
 * one the test run itself was started with (inside a Grillo agent tab, say) never reaches the script.
 */
export function runInProject(script: string, cwd: string, variables: Record<string, string | undefined> = {}): Promise<string[]> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const [name, value] of Object.entries(variables)) {
    if (value === undefined) delete env[name];
    else env[name] = value;
  }
  return new Promise((resolve, reject) => {
    execFile(findBash(), ['-c', script], { cwd, env }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout.split('\n').filter((line) => line !== ''));
    });
  });
}
