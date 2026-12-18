// @ts-check
/**
 * The download site's one script: it makes the visitor's own system the one filled download button (the other system
 * is a text link), asks GitHub for the latest release, points both downloads straight at its installers and writes its
 * version and release day. Without it (no JavaScript, no network, no release yet) both downloads keep their static
 * link to the releases page, so the page always works.
 *
 * The repository comes from the page's `data-repository` attribute and the signing state from `data-installers`
 * (`unsigned` in the pilot, `signed` only if Grillo is one day registered); the stylesheet shows or hides the parts
 * each state has.
 */

/** The one error a malformed answer from GitHub becomes; the page catches it and keeps its static links. */
export class ReleaseDataError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'ReleaseDataError';
  }
}

/** @typedef {{ name: string, url: string }} Installer */
/** @typedef {{ version: string, date: string, windows: Installer | null, mac: Installer | null }} LatestRelease */
/** @typedef {(url: string) => Promise<{ ok: boolean, json: () => Promise<unknown> }>} FetchLatest */
/** @typedef {'windows' | 'mac'} System */
/** @typedef {{ userAgentData?: { platform?: string }, platform?: string, userAgent?: string }} NavigatorLike */

/** The system whose download is the filled button when the visitor's own is not known, as the page is written. */
const DEFAULT_SYSTEM = 'windows';
/** The page's words for each system: on its download, and where it asks whether the visitor uses that system. */
const SYSTEM_WORDS = {
  windows: { download: 'Download for Windows', question: 'Using Windows?' },
  mac: { download: 'Download for Mac', question: 'Using a Mac?' },
};
/** Phones and tablets: neither installer runs there, so the visitor's system counts as not known. */
const PHONE_OR_TABLET = /iphone|ipad|ipod|android/i;

/** The file ending of the installer each system downloads. */
const INSTALLER_ENDINGS = { windows: '.exe', mac: '.dmg' };
const PUBLISH_DATE = /^(\d{4}-\d{2}-\d{2})T/;
/** The months as the page writes them in a release day ("22 Oct 2026"), whatever the visitor's language. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A file name GitHub accepts for a release asset: letters, digits, dot, dash and underscore. */
const ASSET_NAME = /^[\w.-]+$/;

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether `date` (`yyyy-mm-dd`) is a day the calendar has: month 13 and 30 February are not.
 * @param {string} date
 */
function isCalendarDay(date) {
  const time = Date.parse(`${date}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(date);
}

/**
 * A release day in words, "22 Oct 2026".
 * @param {string} date a calendar day as `yyyy-mm-dd`
 */
function dayInWords(date) {
  const [year, month, day] = date.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/**
 * Whether `link` is the file `name` under the repository's release downloads, as a browser reads the link: a browser
 * turns a backslash into a slash, steps out of a folder on `..` or `%2e%2e` and drops a tab or a line break, so the
 * link is read the way a browser does, and one that reads differently from how it is written is refused too.
 * @param {string} link
 * @param {string} repository `owner/repo`
 * @param {string} name
 */
function isRepositoryDownload(link, repository, name) {
  let read;
  try {
    read = new URL(link);
  } catch {
    return false;
  }
  if (read.href !== link || read.origin !== 'https://github.com') return false;
  if (read.username !== '' || read.password !== '' || read.search !== '' || read.hash !== '') return false;
  const downloads = `/${repository}/releases/download/`;
  if (!read.pathname.startsWith(downloads)) return false;
  const [tag, file, ...deeper] = read.pathname.slice(downloads.length).split('/');
  return tag !== '' && file === name && deeper.length === 0;
}

/**
 * The first asset whose name ends with `ending` and whose link is that very file under the repository's release
 * downloads; any other asset is skipped.
 * @param {unknown[]} assets
 * @param {string} repository
 * @param {string} ending
 * @returns {Installer | null}
 */
function installerEndingWith(assets, repository, ending) {
  for (const asset of assets) {
    if (!isRecord(asset)) continue;
    const { name, browser_download_url: url } = asset;
    if (typeof name !== 'string' || typeof url !== 'string') continue;
    if (!ASSET_NAME.test(name) || !name.endsWith(ending) || !isRepositoryDownload(url, repository, name)) continue;
    return { name, url };
  }
  return null;
}

/**
 * Reads GitHub's answer for the latest release (`GET /repos/{owner}/{repo}/releases/latest`).
 * @param {unknown} answer the parsed JSON body
 * @param {string} repository `owner/repo`
 * @returns {LatestRelease}
 * @throws {ReleaseDataError} when the answer is not a release
 */
export function readLatestRelease(answer, repository) {
  if (!isRecord(answer)) throw new ReleaseDataError('The latest release is not an object.');
  const { tag_name: tag, published_at: publishedAt, assets } = answer;
  if (typeof tag !== 'string') throw new ReleaseDataError('The latest release has no tag.');
  const version = tag.replace(/^v/, '');
  if (version === '') throw new ReleaseDataError('The latest release has an empty tag.');
  const date = typeof publishedAt === 'string' ? PUBLISH_DATE.exec(publishedAt)?.[1] : undefined;
  if (date === undefined || !isCalendarDay(date)) throw new ReleaseDataError('The latest release has no publish date.');
  if (!Array.isArray(assets)) throw new ReleaseDataError('The latest release has no list of assets.');
  return {
    version,
    date,
    windows: installerEndingWith(assets, repository, INSTALLER_ENDINGS.windows),
    mac: installerEndingWith(assets, repository, INSTALLER_ENDINGS.mac),
  };
}

/**
 * Points both downloads at the release's installers, names the files in the install steps, and writes the version
 * under the button and the release day beside "Older versions". A system the release has no installer for keeps its
 * link to the releases page.
 * @param {Document} document
 * @param {LatestRelease} release
 */
export function showRelease(document, release) {
  for (const system of /** @type {const} */ (['windows', 'mac'])) {
    const installer = release[system];
    if (!installer) continue;
    document.querySelector(`a[data-download="${system}"]`)?.setAttribute('href', installer.url);
    for (const name of document.querySelectorAll(`[data-file="${system}"]`)) name.textContent = installer.name;
  }
  const versionLine = document.querySelector('[data-version-line]');
  if (versionLine) versionLine.textContent = `Version ${release.version} · free`;
  const releaseDay = document.querySelector('[data-release-day]');
  if (releaseDay) {
    releaseDay.textContent = `Released ${dayInWords(release.date)}`;
    releaseDay.removeAttribute('hidden');
  }
}

/**
 * The visitor's system, from what the browser says about itself; `null` when it is neither Windows nor a Mac.
 * @param {NavigatorLike} navigator
 * @returns {System | null}
 */
export function detectSystem(navigator) {
  const described = [navigator.userAgentData?.platform, navigator.platform, navigator.userAgent].join(' ');
  if (PHONE_OR_TABLET.test(described)) return null;
  if (/mac/i.test(described)) return 'mac';
  if (/win/i.test(described)) return 'windows';
  return null;
}

/**
 * Makes the visitor's own system the one filled download button and the other system the text link under it. With no
 * system known, Windows is the button.
 * @param {Document} document
 * @param {System | null} system
 */
export function showOwnSystemFirst(document, system) {
  const own = system ?? DEFAULT_SYSTEM;
  const button = document.querySelector('a[data-own-system]');
  const link = document.querySelector('a[data-other-system]');
  const shown = button?.getAttribute('data-download');
  if (!button || !link || (shown !== 'windows' && shown !== 'mac') || shown === own) return;
  // The button shows the system the visitor does not use: the two downloads trade places, system and link.
  const [buttonLeadsTo, linkLeadsTo] = [link.getAttribute('href') ?? '', button.getAttribute('href') ?? ''];
  button.setAttribute('data-download', own);
  button.setAttribute('href', buttonLeadsTo);
  link.setAttribute('data-download', shown);
  link.setAttribute('href', linkLeadsTo);
  link.textContent = SYSTEM_WORDS[shown].download;
  const label = button.querySelector('[data-download-label]');
  if (label) label.textContent = SYSTEM_WORDS[own].download;
  const question = document.querySelector('[data-other-system-question]');
  if (question) question.textContent = SYSTEM_WORDS[shown].question;
}

/**
 * Asks GitHub for the latest release of the page's repository and shows it; on any failure the page stays as it is.
 * @param {Document} document
 * @param {FetchLatest} fetchLatest
 */
export async function start(document, fetchLatest) {
  const repository = document.documentElement.dataset.repository;
  if (!repository) return;
  try {
    const response = await fetchLatest(`https://api.github.com/repos/${repository}/releases/latest`);
    if (!response.ok) return;
    showRelease(document, readLatestRelease(await response.json(), repository));
  } catch {
    // No network, no release yet or a malformed answer: the static links to the releases page stay.
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  showOwnSystemFirst(document, detectSystem(window.navigator));
  start(document, (url) => window.fetch(url));
}
