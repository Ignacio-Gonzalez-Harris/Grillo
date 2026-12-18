// @ts-check
/**
 * The download site's one script: it makes the visitor's own system the one filled download button (the other system
 * is a text link), shows the install steps of that system and changes them on the Windows | Mac switch, asks GitHub
 * for the latest release, points every download straight at its installers and writes its version, its release day
 * and the installer's file name. Once a download is pressed it ticks step 1 and marks step 2 as the one to do now.
 * On a phone or tablet, where neither installer runs, the downloads give way to a card that sends the page's address
 * to a computer. When the latest release cannot be read, every download keeps its link to the releases page and the
 * page says which file to pick there. Without the script (no JavaScript) the downloads keep that link too and both
 * systems' steps stay readable, so the page always works.
 *
 * The repository comes from the page's `data-repository` attribute and the signing state from `data-installers`
 * (`unsigned` in the pilot, `signed` only if Grillo is one day registered). The script marks what it finds on the
 * page's `<html>` element (`data-system`, `data-device`, `data-release`) and on the install steps; the stylesheet
 * shows or hides the parts each state has.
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
/**
 * What the page reads of the browser: what it says about itself, and its way to copy text.
 * @typedef {{
 *   userAgentData?: { platform?: string, mobile?: boolean },
 *   platform?: string,
 *   userAgent?: string,
 *   maxTouchPoints?: number,
 *   clipboard?: { writeText: (text: string) => Promise<void> },
 * }} NavigatorLike
 */

/** The system whose download is the filled button when the visitor's own is not known, as the page is written. */
const DEFAULT_SYSTEM = 'windows';
/**
 * The page's words for each system: on its download, where it asks whether the visitor uses that system, and above
 * its install steps.
 */
const SYSTEM_WORDS = {
  windows: { download: 'Download for Windows', question: 'Using Windows?', steps: 'Get Grillo running on Windows' },
  mac: { download: 'Download for Mac', question: 'Using a Mac?', steps: 'Get Grillo running on your Mac' },
};
/** How a phone or tablet names itself: neither installer runs there. */
const PHONE_OR_TABLET = /iphone|ipad|ipod|android/i;
/**
 * The newer iPads say they are a Mac, but have a touch screen: an iPad reports five touch points, a Mac none. More
 * than this many is the usual line between the two.
 */
const MOST_TOUCH_POINTS_OF_A_MAC = 1;
/** The words of the states the script shows, where the page does not hold them itself. */
const WORDS = {
  noReleaseButton: 'Free · opens the list of versions',
  noReleaseLine: {
    beforeWindowsEnding: 'We could not find the newest version automatically. On the page that opens, choose the file ending in ',
    beforeMacEnding: ' (Windows) or ',
    afterMacEnding: ' (Mac).',
  },
  downloadStarted: 'Your browser shows the download at the top or the bottom of its window. Nothing started? ',
  downloadAgain: 'Download again',
  invitedOnAPhone: 'download Grillo on your laptop',
  mailSubject: 'Grillo download page',
  copied: 'Link copied.',
  notCopied: 'The link could not be copied. Copy the address from the top of your browser.',
};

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
 * Whether `link` leads straight to an installer of `system` under the repository's release downloads: the check a
 * link from the release passed, made again on the link the visitor presses.
 * @param {string} link
 * @param {string} repository `owner/repo`
 * @param {System} system
 */
function isInstallerOf(link, repository, system) {
  const name = link.slice(link.lastIndexOf('/') + 1);
  return ASSET_NAME.test(name) && name.endsWith(INSTALLER_ENDINGS[system]) && isRepositoryDownload(link, repository, name);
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
 * Points every download at the release's installers, names the files in the install steps, and writes the version
 * under each download button and the release day beside "Older versions". A system the release has no installer for
 * keeps its link to the releases page. Whatever comes from the release is written as text, never as markup.
 * @param {Document} document
 * @param {LatestRelease} release
 */
export function showRelease(document, release) {
  for (const system of /** @type {const} */ (['windows', 'mac'])) {
    const installer = release[system];
    if (!installer) continue;
    for (const download of document.querySelectorAll(`a[data-download="${system}"]`)) {
      download.setAttribute('href', installer.url);
    }
    for (const name of document.querySelectorAll(`[data-file="${system}"]`)) name.textContent = installer.name;
    for (const sentence of document.querySelectorAll(`[data-file-called="${system}"]`)) {
      sentence.textContent = `It is called ${installer.name}.`;
    }
  }
  for (const versionLine of document.querySelectorAll('[data-version-line]')) {
    versionLine.textContent = `Version ${release.version} · free`;
  }
  const releaseDay = document.querySelector('[data-release-day]');
  if (releaseDay) {
    releaseDay.textContent = `Released ${dayInWords(release.date)}`;
    releaseDay.removeAttribute('hidden');
  }
}

/**
 * The latest release could not be read: every download keeps its link to the releases page, and the page says so on
 * the buttons, in the line under the hero's button and (through the stylesheet) in step 1, which names the file to
 * pick there.
 * @param {Document} document
 */
function showNoRelease(document) {
  document.documentElement.setAttribute('data-release', 'not-found');
  for (const versionLine of document.querySelectorAll('[data-version-line]')) versionLine.textContent = WORDS.noReleaseButton;
  const line = document.querySelector('[data-no-release-line]');
  if (!line) return;
  const { beforeWindowsEnding, beforeMacEnding, afterMacEnding } = WORDS.noReleaseLine;
  const [windowsEnding, macEnding] = [INSTALLER_ENDINGS.windows, INSTALLER_ENDINGS.mac].map((ending) => {
    const strong = document.createElement('strong');
    strong.textContent = ending;
    return strong;
  });
  line.replaceChildren(beforeWindowsEnding, windowsEnding, beforeMacEnding, macEnding, afterMacEnding);
  line.removeAttribute('hidden');
}

/**
 * What the browser says about itself, in one line.
 * @param {NavigatorLike} navigator
 */
function describedBy(navigator) {
  return [navigator.userAgentData?.platform, navigator.platform, navigator.userAgent].join(' ');
}

/**
 * Whether the visitor is on a phone or a tablet, where neither installer runs.
 * @param {NavigatorLike} navigator
 */
export function isPhoneOrTablet(navigator) {
  const described = describedBy(navigator);
  if (navigator.userAgentData?.mobile === true || PHONE_OR_TABLET.test(described)) return true;
  return /mac/i.test(described) && (navigator.maxTouchPoints ?? 0) > MOST_TOUCH_POINTS_OF_A_MAC;
}

/**
 * The visitor's system, from what the browser says about itself; `null` when it is neither Windows nor a Mac.
 * @param {NavigatorLike} navigator
 * @returns {System | null}
 */
export function detectSystem(navigator) {
  if (isPhoneOrTablet(navigator)) return null;
  const described = describedBy(navigator);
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
 * Shows the install steps of one system and hides the other's: the system is marked on the page (the stylesheet
 * hides the other system's steps), named in the heading above the steps and pressed on the Windows | Mac switch.
 * @param {Document} document
 * @param {System} system
 */
export function showInstallSteps(document, system) {
  document.documentElement.setAttribute('data-system', system);
  const heading = document.querySelector('[data-install-heading]');
  if (heading) heading.textContent = SYSTEM_WORDS[system].steps;
  for (const choice of document.querySelectorAll('button[data-show-system]')) {
    choice.setAttribute('aria-pressed', String(choice.getAttribute('data-show-system') === system));
  }
}

/**
 * Makes each choice of the Windows | Mac switch show its system's install steps, in place.
 * @param {Document} document
 */
function listenToSystemSwitch(document) {
  for (const choice of document.querySelectorAll('button[data-show-system]')) {
    const system = choice.getAttribute('data-show-system');
    if (system !== 'windows' && system !== 'mac') continue;
    choice.addEventListener('click', () => showInstallSteps(document, system));
  }
}

/**
 * The download of `system` started: its install steps are the ones shown, step 1 is ticked and offers the download
 * again in place of its button, step 2 is the one to do now, and the page moves to the steps.
 * @param {Document} document
 * @param {System} system
 * @param {string} link where the installer is downloaded from
 */
function showDownloadStarted(document, system, link) {
  const [download, open] = document.querySelectorAll(`[data-install="${system}"] .dl-seq > li`);
  if (!download || !open) return;
  showInstallSteps(document, system);
  if (!download.classList.contains('done')) {
    download.classList.add('done');
    const again = document.createElement('a');
    again.setAttribute('data-download', system);
    again.setAttribute('href', link);
    again.textContent = WORDS.downloadAgain;
    const line = document.createElement('p');
    line.append(WORDS.downloadStarted, again);
    download.querySelector('.dl-seq-body')?.append(line);
  }
  open.setAttribute('aria-current', 'step');
  (download.closest('.dl-card') ?? download).scrollIntoView();
}

/**
 * Makes a press on a download that leads straight to an installer show that the download started. The press itself
 * is left alone: the browser follows the link, which is what downloads the file. A download that still leads to the
 * releases page opens that page and marks nothing.
 * @param {Document} document
 */
function listenToDownloads(document) {
  const repository = document.documentElement.dataset.repository;
  if (!repository) return;
  for (const download of document.querySelectorAll('a[data-download]')) {
    download.addEventListener('click', () => {
      // Read at the press: the release may have pointed the download at an installer since the page opened.
      const system = download.getAttribute('data-download');
      const link = download.getAttribute('href') ?? '';
      if ((system !== 'windows' && system !== 'mac') || !isInstallerOf(link, repository, system)) return;
      showDownloadStarted(document, system, link);
    });
  }
}

/**
 * The page's own address, to send to a computer: without the query and the fragment it was opened with, which the
 * page does not use and anyone who shared the link could have written.
 * @param {Document} document
 */
function pageAddress(document) {
  const address = new URL(document.URL);
  address.search = '';
  address.hash = '';
  address.username = '';
  address.password = '';
  return address.href;
}

/**
 * Copies `text`; resolves to whether it reached the clipboard.
 * @param {NavigatorLike} navigator
 * @param {string} text
 */
async function copyText(navigator, text) {
  try {
    if (!navigator.clipboard) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Fits the page to a phone or tablet: the downloads and the install steps give way (through the stylesheet) to the
 * card that sends the page's address to a computer. "Copy link" copies the address and says whether it did; "Email me
 * this link" opens the visitor's own mail program with the address in the text and nobody to send it to.
 * @param {Document} document
 * @param {NavigatorLike} navigator
 */
function showForPhone(document, navigator) {
  document.documentElement.setAttribute('data-device', 'phone');
  for (const words of document.querySelectorAll('[data-invited-download]')) words.textContent = WORDS.invitedOnAPhone;
  const address = pageAddress(document);
  const mail = `mailto:?subject=${encodeURIComponent(WORDS.mailSubject)}&body=${encodeURIComponent(address)}`;
  document.querySelector('a[data-email-link]')?.setAttribute('href', mail);
  const status = document.querySelector('[data-copy-status]');
  document.querySelector('button[data-copy-link]')?.addEventListener('click', async () => {
    const words = (await copyText(navigator, address)) ? WORDS.copied : WORDS.notCopied;
    if (status) status.textContent = words;
  });
}

/**
 * Fits the page to its visitor: their own system's download first and its install steps shown, the other system's
 * steps one press away on the switch. With no system known, the page is fitted for Windows; on a phone or tablet it
 * offers no download at all.
 * @param {Document} document
 * @param {NavigatorLike} navigator
 */
export function showForVisitor(document, navigator) {
  if (isPhoneOrTablet(navigator)) {
    showForPhone(document, navigator);
    return;
  }
  const system = detectSystem(navigator);
  showOwnSystemFirst(document, system);
  showInstallSteps(document, system ?? DEFAULT_SYSTEM);
  listenToSystemSwitch(document);
  listenToDownloads(document);
}

/**
 * GitHub's latest release of `repository`; `null` when it cannot be read (no network, no release yet or a malformed
 * answer).
 * @param {string} repository `owner/repo`
 * @param {FetchLatest} fetchLatest
 * @returns {Promise<LatestRelease | null>}
 */
async function latestRelease(repository, fetchLatest) {
  try {
    const response = await fetchLatest(`https://api.github.com/repos/${repository}/releases/latest`);
    return response.ok ? readLatestRelease(await response.json(), repository) : null;
  } catch {
    return null;
  }
}

/**
 * Asks GitHub for the latest release of the page's repository and shows it; when it cannot be read, the page says so
 * and its downloads keep their link to the releases page.
 * @param {Document} document
 * @param {FetchLatest} fetchLatest
 */
export async function start(document, fetchLatest) {
  const repository = document.documentElement.dataset.repository;
  if (!repository) return;
  const release = await latestRelease(repository, fetchLatest);
  if (release) showRelease(document, release);
  else showNoRelease(document);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  showForVisitor(document, window.navigator);
  start(document, (url) => window.fetch(url));
}
