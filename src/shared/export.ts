/**
 * Saving an exported file (the PRD page's Export, decision record for the UX redesign, section 8): the renderer hands
 * main a file's name and text, main saves it straight into the laptop's Downloads folder and answers where it went.
 * A name already taken there gets a number added. "Show in folder" opens the folder of a file main saved this way,
 * and of no other.
 */

/** A file main saved: the name it got, which may carry an added number, and its full path. */
export interface SavedExport {
  name: string;
  path: string;
}

declare module './ipc' {
  interface InvokeChannels {
    /** Saves the file into the Downloads folder and answers where it went. */
    'export:save': { request: { name: string; content: string }; response: SavedExport };
    /** Opens the folder of a file `export:save` saved, with the file selected. */
    'export:show': { request: { path: string }; response: void };
  }
}
