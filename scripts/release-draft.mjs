import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

function gh(...args) {
  return JSON.parse(execFileSync('gh', ['api', ...args], { encoding: 'utf8' }));
}

// Read before creating so retries reuse the existing draft. Never post twice
// after an ambiguous response, even if the draft list is eventually consistent.
export async function ensureDraft(repo, tag, sha, api = gh, wait = sleep) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^v\d+\.\d+\.\d+$/.test(tag) || !/^[a-f0-9]{40}$/.test(sha)) {
    throw new Error('Invalid release identity');
  }
  const endpoint = 'repos/' + repo + '/releases';
  function lookup() {
    const matches = api(endpoint + '?per_page=100', '--paginate', '--slurp')
      .flat().filter((release) => release.tag_name === tag);
    if (matches.length > 1) throw new Error('Multiple releases for ' + tag);
    return matches[0];
  }

  let release = lookup();
  if (!release) {
    try {
      release = api(endpoint, '--method', 'POST', '-f', 'tag_name=' + tag,
        '-f', 'target_commitish=' + sha, '-F', 'draft=true', '-f', 'name=Nooki ' + tag);
    } catch (error) {
      for (const delay of [2000, 4000, 8000]) {
        await wait(delay);
        release = lookup();
        if (release) break;
      }
      if (!release) throw error;
    }
  }
  if (release.tag_name !== tag || release.draft !== true ||
      !Number.isSafeInteger(release.id) || release.id <= 0) {
    throw new Error('Expected an unpublished draft for ' + tag);
  }
  return release.id;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , tag, sha] = process.argv;
  console.log(await ensureDraft(process.env.GITHUB_REPOSITORY, tag, sha));
}
