import fs from 'node:fs';

/**
 * Replaces a file in one step, so a crash cannot leave half of it. When it throws, the file is as
 * it was.
 */
export function replaceFile(file: string, text: string): void {
  // Not named like a study, so neither the list nor the watcher takes it for one
  const temporary = `${file}.tmp`;
  try {
    fs.writeFileSync(temporary, text, { encoding: 'utf-8', flush: true });
    fs.renameSync(temporary, file);
  } catch (error) {
    try {
      fs.rmSync(temporary, { force: true });
    } catch {
      // The next save writes over it
    }
    throw error;
  }
}
