import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(__dirname, '..');
const lockPath = join(webRoot, 'sumito-q.lock.json');
const outDir = join(webRoot, 'public', 'wasm');
const manifestPath = join(outDir, '.manifest.json');

const args = new Set(process.argv.slice(2));
const force = args.has('--force');
const ifMissing = args.has('--if-missing');

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function parseSha256Sums(text) {
  const map = new Map();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([a-f0-9]{64})\s+\*?(.+)$/i.exec(line);
    if (match) {
      map.set(match[2].trim(), match[1].toLowerCase());
    }
  }
  return map;
}

/** Minimal zero-dependency ZIP reader supporting stored (0) and deflate (8) entries. */
function extractZipEntries(zipBuffer) {
  const view = new DataView(zipBuffer.buffer, zipBuffer.byteOffset, zipBuffer.byteLength);
  let eocdOffset = -1;
  for (let i = zipBuffer.byteLength - 22; i >= Math.max(0, zipBuffer.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: end of central directory record not found.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const entries = new Map();

  for (let i = 0; i < totalEntries; i++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) {
      throw new Error('Invalid ZIP archive: central directory signature mismatch.');
    }
    const compressionMethod = view.getUint16(cdOffset + 10, true);
    const compressedSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);

    const entryName = zipBuffer.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (entryName.endsWith('/')) continue;

    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local header for entry '${entryName}'.`);
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const raw = zipBuffer.subarray(dataStart, dataStart + compressedSize);

    let data;
    if (compressionMethod === 0) {
      data = Buffer.from(raw);
    } else if (compressionMethod === 8) {
      data = inflateRawSync(raw);
    } else {
      throw new Error(`Unsupported ZIP compression method ${compressionMethod} for '${entryName}'.`);
    }
    entries.set(basename(entryName), data);
  }

  return entries;
}

function isAlreadyUpToDate(lock) {
  if (!existsSync(manifestPath)) return false;
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (manifest.repo !== lock.repo || manifest.tag !== lock.tag) return false;
    for (const file of lock.requiredFiles) {
      const fullPath = join(outDir, file);
      if (!existsSync(fullPath)) return false;
      const expected = lock.expectedSha256?.[file];
      if (expected && sha256(readFileSync(fullPath)) !== expected.toLowerCase()) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function downloadBuffer(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'abalone-online-fetch-sumito-q' },
    redirect: 'follow',
  });
  if (!response.ok) {
    throw new Error(`Failed to download ${url}: HTTP ${response.status} ${response.statusText}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

async function main() {
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));

  if (!force && isAlreadyUpToDate(lock)) {
    if (!ifMissing) {
      console.log(`Sumito-Q ${lock.tag} artifacts are already up to date in public/wasm/.`);
    }
    return;
  }

  const baseUrl = `https://github.com/${lock.repo}/releases/download/${lock.tag}`;
  console.log(`Fetching Sumito-Q ${lock.tag} from ${lock.repo}...`);

  const sumsText = (await downloadBuffer(`${baseUrl}/SHA256SUMS.txt`)).toString('utf8');
  const upstreamSums = parseSha256Sums(sumsText);

  const extractedFiles = new Map();
  const archiveNames = Object.keys(lock.archives ?? {});

  for (const archiveName of archiveNames) {
    const zipBuf = await downloadBuffer(`${baseUrl}/${archiveName}`);
    const actualHash = sha256(zipBuf);
    const lockedHash = lock.archives[archiveName]?.toLowerCase();
    const upstreamHash = upstreamSums.get(archiveName);

    if (lockedHash && actualHash !== lockedHash) {
      throw new Error(
        `SHA-256 mismatch for ${archiveName}: expected ${lockedHash} (lockfile), got ${actualHash}.`,
      );
    }
    if (upstreamHash && actualHash !== upstreamHash) {
      throw new Error(
        `SHA-256 mismatch for ${archiveName}: expected ${upstreamHash} (SHA256SUMS.txt), got ${actualHash}.`,
      );
    }

    for (const [name, data] of extractZipEntries(zipBuf)) {
      extractedFiles.set(name, data);
    }
  }

  mkdirSync(outDir, { recursive: true });

  const writtenHashes = {};
  for (const fileName of lock.requiredFiles) {
    const data = extractedFiles.get(fileName);
    if (!data) {
      throw new Error(`Required Sumito-Q file '${fileName}' was missing from release archives.`);
    }
    const actualHash = sha256(data);
    const lockedFileHash = lock.expectedSha256?.[fileName]?.toLowerCase();
    const upstreamFileHash = upstreamSums.get(fileName);

    if (lockedFileHash && actualHash !== lockedFileHash) {
      throw new Error(
        `SHA-256 mismatch for ${fileName}: expected ${lockedFileHash}, got ${actualHash}.`,
      );
    }
    if (upstreamFileHash && actualHash !== upstreamFileHash) {
      throw new Error(
        `SHA-256 mismatch for ${fileName}: expected ${upstreamFileHash} (SHA256SUMS.txt), got ${actualHash}.`,
      );
    }

    writeFileSync(join(outDir, fileName), data);
    writtenHashes[fileName] = actualHash;
  }

  writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        repo: lock.repo,
        tag: lock.tag,
        fetchedAtUtc: new Date().toISOString(),
        files: writtenHashes,
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  console.log(
    `Verified and extracted ${lock.requiredFiles.length} Sumito-Q ${lock.tag} files into public/wasm/.`,
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
