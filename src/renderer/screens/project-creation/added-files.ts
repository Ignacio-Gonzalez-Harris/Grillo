/** The text files a member adds to the idea: which ones Grillo takes, and what each one counts as. */
import type { SourceKind } from '../../../main/store/types';

/** What a file is, as the source it becomes: notes (`document`) or the transcript of a conversation (`meeting`). */
export type FileKind = Extract<SourceKind, 'document' | 'meeting'>;

export interface AddedFile {
  name: string;
  text: string;
  /** In bytes, as the laptop says it. */
  size: number;
  kind: FileKind;
}

/** What the file picker offers. */
export const FILE_TYPES = ['.txt', '.md', '.vtt', '.srt'] as const;
/** The subtitle formats a recorded call is exported in: such a file starts as a transcript. */
const TRANSCRIPT_TYPES: ReadonlySet<string> = new Set(['.vtt', '.srt']);

const BYTES_PER_KB = 1024;

/** The mark of a file, in the words the steps use inside a sentence. */
export const FILE_KIND_WORDS: Record<FileKind, string> = { document: 'notes', meeting: 'a transcript' };

function typeOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot).toLowerCase();
}

/**
 * Reads the picked files. The picker's own window can show every file, so one of another type, or an empty one, is
 * left out here, and `refused` says so for each.
 */
export async function readAddedFiles(picked: readonly File[]): Promise<{ added: AddedFile[]; refused: string[] }> {
  const added: AddedFile[] = [];
  const refused: string[] = [];
  for (const file of picked) {
    const type = typeOf(file.name);
    if (!(FILE_TYPES as readonly string[]).includes(type)) {
      refused.push(`${file.name} was not added: Grillo reads ${FILE_TYPES.slice(0, -1).join(', ')} and ${FILE_TYPES.at(-1) ?? ''} files only.`);
      continue;
    }
    const text = await file.text();
    if (text.trim() === '') refused.push(`${file.name} was not added: there is no text in it.`);
    else added.push({ name: file.name, text, size: file.size, kind: TRANSCRIPT_TYPES.has(type) ? 'meeting' : 'document' });
  }
  return { added, refused };
}

export function sizeInWords(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / BYTES_PER_KB))} KB`;
}
