/**
 * Older builds stay online next to the current one, each under a page of its own
 * (`play-<version>-<content>.html`, written by the build, kept by the deploy with the assets it
 * names): a match started before an update is finished with the build it was started with.
 */
import { BASE_CONTENT_HASH, GAME_VERSION } from './net';

const pageOf = (version: number, contentHash: string): string => `play-${version}-${contentHash.slice(0, 8)}.html`;

/** The address, on this same site, of the build a match was started with; null = this one, or no longer online. */
export async function findBuild(version: number, contentHash: string): Promise<string | null> {
    if (!Number.isInteger(version) || !/^[a-f0-9]{8}/.test(contentHash)) return null;
    if (version === GAME_VERSION && contentHash.startsWith(BASE_CONTENT_HASH)) return null;
    const page = pageOf(version, contentHash);
    if (location.pathname.endsWith(`/${page}`)) return null;
    const answer = await fetch(page, { method: 'HEAD', cache: 'no-cache' }).catch(() => null);
    return answer?.ok ? new URL(page, location.href).href : null;
}

/** On an older build's page without a match to finish: back to the current game. */
export function leaveOldBuild(): boolean {
    if (!/\/play-\d+-[a-f0-9]{8}\.html$/.test(location.pathname)) return false;
    location.replace(new URL('./', location.href).href);
    return true;
}
