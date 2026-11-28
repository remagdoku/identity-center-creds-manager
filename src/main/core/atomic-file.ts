import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const sleepBuffer = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms: number): void {
  Atomics.wait(sleepBuffer, 0, 0, ms);
}

/** Resolves symlinks so that writing replaces the target file, not the link itself. */
function resolveTarget(filePath: string): string {
  try {
    return fs.realpathSync(filePath);
  } catch {
    return filePath;
  }
}

export function readTextFileSync(filePath: string): string {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}

/**
 * Atomically replaces `filePath` with `content`: the data is written and flushed to a temporary
 * file in the same directory (created with owner-only permissions) which is then renamed over the
 * destination, so readers never observe a partially written file.
 *
 * Synchronous on purpose: callers perform read-modify-write cycles, and keeping them synchronous
 * makes each cycle atomic with respect to the rest of the (single-threaded) main process.
 */
export function writeFileAtomicSync(filePath: string, content: string | Uint8Array): void {
  const target = resolveTarget(filePath);
  const directory = path.dirname(target);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });

  const tempPath = path.join(
    directory,
    `.${path.basename(target)}.${randomBytes(6).toString('hex')}.tmp`,
  );
  const fd = fs.openSync(tempPath, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }

  try {
    renameWithRetry(tempPath, target);
  } catch (error) {
    fs.rmSync(tempPath, { force: true });
    throw error;
  }
}

/** On Windows, antivirus or a concurrent reader can briefly lock the destination file. */
function renameWithRetry(from: string, to: string): void {
  const delays = [20, 50, 100, 200, 400];
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      const delay = delays[attempt];
      if (!RETRYABLE_RENAME_CODES.has(code) || delay === undefined) throw error;
      sleepSync(delay);
    }
  }
}
