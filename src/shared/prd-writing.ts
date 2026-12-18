/**
 * How far the PRD writer is (resources/skills/README.md, Agent-to-screen protocol). The writer is an agent, so all
 * Grillo knows of its progress is the small file it keeps in the project folder while it writes. The main process
 * reads that file for the window: one call, and one event when what it says changes. Grillo never guesses.
 */

/** The four steps of writing a version, in the order the writer takes them (`grillo-prd`, "Writing a version"). */
export const PRD_WRITING_STEPS = ['reading-answers', 'reading-discussions', 'writing-sections', 'adding-sources'] as const;
export type PrdWritingStep = (typeof PRD_WRITING_STEPS)[number];

/** What a well-formed progress file says. */
export interface PrdWritingProgress {
  /** The number the version is to get, as the writer read it when it started. */
  version: number;
  step: PrdWritingStep;
  /** The section being written, one of the project's own section names; null when the file names none. */
  section: string | null;
}

/**
 * - `none`: no progress to show. No file, or a file that is not what the writer writes.
 * - `writing`: the agent tab that keeps the file is running.
 * - `stopped`: the file was left behind by a tab that no longer runs, so the writing stopped before the version was saved.
 */
export type PrdWriting = { state: 'none' } | ({ state: 'writing' | 'stopped' } & PrdWritingProgress);

declare module './ipc' {
  interface InvokeChannels {
    /** How far the writer is in this project folder. Main follows the folder asked about last and announces its changes. */
    'prd-writing:read': { request: { folder: string }; response: PrdWriting };
  }
  interface EventChannels {
    /** The followed folder's reading changed: a step, a section, the writer stopped, or the version was saved. */
    'prd-writing:changed': { folder: string; writing: PrdWriting };
  }
}
