import { createHash } from 'node:crypto';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) args.set(process.argv[index], process.argv[index + 1]);
const required = ['--site', '--revision'];
for (const key of required) if (!args.has(key)) throw new Error(`Missing ${key}`);
const site = args.get('--site').replace(/\/$/, '');
const revision = args.get('--revision');
const manifestUrl = `${site}/release-manifest.json`;
const manifestResponse = await fetch(manifestUrl, { cache: 'no-store' });
if (!manifestResponse.ok) throw new Error(`Harness release manifest unavailable: ${manifestResponse.status} ${manifestUrl}`);
const manifest = await manifestResponse.json();
if (manifest.revision !== revision) throw new Error(`Published site revision ${manifest.revision} does not match tested revision ${revision}`);
if (!manifest.repository || !manifest.artifacts?.length) throw new Error('Release manifest must list a public repository and downloadable artifacts');

const repo = new URL(manifest.repository);
const commitUrl = manifest.commitUrl || `${manifest.repository.replace(/\/$/, '')}/commit/${revision}`;
const commitResponse = await fetch(commitUrl, { redirect: 'follow' });
if (!commitResponse.ok) throw new Error(`Public repository revision check failed: HTTP ${commitResponse.status} ${commitUrl}`);
console.log(`PASS public repository: ${commitUrl}`);

for (const artifact of manifest.artifacts) {
  if (!artifact.name || !artifact.url || !/^[a-f0-9]{64}$/i.test(artifact.sha256 || '')) throw new Error('Each artifact needs name, URL, and SHA-256');
  const url = new URL(artifact.url, site);
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Artifact ${artifact.name} unavailable: HTTP ${response.status}`);
  const digest = createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex');
  if (digest.toLowerCase() !== artifact.sha256.toLowerCase()) throw new Error(`Artifact checksum mismatch: ${artifact.name}`);
  console.log(`PASS ${artifact.target || 'artifact'} ${artifact.name} ${digest}`);
}
console.log(`PASS published site ${site} revision ${revision}`);
