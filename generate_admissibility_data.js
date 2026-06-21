import {availableParallelism} from "node:os";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {isMainThread, workerData, Worker} from "node:worker_threads";
import {gunzipSync, gzipSync} from "node:zlib";

import {admissibleCodes} from "./admissible_codes.js";
import {decodePrimeIndexData} from "./docs/natural_number_encoding.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ARTIFACTS = path.join(ROOT, "_admissibility");
const ARTIFACT_MAGIC = "ADC1";
const ARTIFACT_HEADER_SIZE = 28;
const BUNDLE_MAGIC = "ADM1";
const BUNDLE_HEADER_SIZE = 16;
const SEGMENT_HEADER_SIZE = 20;
const BASE_STRIDE = 50;
const DENSE_STRIDE = 100;
const MEDIUM_STRIDE = 500;
const RAW_CHUNK_SIZE = 100_000;
// Initial allocation estimates. The observed rank after each chunk decides when to stop.
const RAW_PER_RANK = {buchholz_1: 2, buchholz: 2.6, ebocf: 1.4};

function requireInteger(value, minimum, name) {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new RangeError(`${name} must be an integer at least ${minimum}`);
  }
}

function readPrimeIndex(filename) {
  const bytes = gunzipSync(fs.readFileSync(filename));
  return decodePrimeIndexData(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
}

function readMagic(bytes, offset = 0) {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

function writeMagic(bytes, magic, offset = 0) {
  for (let index = 0; index < magic.length; index += 1) {
    bytes[offset + index] = magic.charCodeAt(index);
  }
}

function bitWidth(value) {
  requireInteger(value, 0, "bit-packed value");
  return 32 - Math.clz32(value);
}

function maximum(values) {
  let result = 0;
  for (const value of values) {
    result = Math.max(result, value);
  }
  return result;
}

function packValues(values, bits) {
  const output = new Uint8Array(Math.ceil(values.length * bits / 8));
  let word = 0, available = 0, offset = 0;
  for (const value of values) {
    if (bitWidth(value) > bits) {
      throw new RangeError("value exceeds packed bit width");
    }
    word += value * (1 << available);
    available += bits;
    while (available >= 8) {
      output[offset++] = word;
      word = Math.floor(word / 256);
      available -= 8;
    }
  }
  if (available) output[offset] = word;
  return output;
}

function unpackValues(bytes, count, bits) {
  if (bytes.byteLength !== Math.ceil(count * bits / 8)) {
    throw new Error("invalid bit-packed payload size");
  }
  const values = new Uint32Array(count), base = 2 ** bits;
  let word = 0, scale = 1, offset = 0;
  for (let index = 0; index < count; index += 1) {
    while (scale < base) {
      word += bytes[offset++] * scale;
      scale *= 256;
    }
    values[index] = word % base;
    word = Math.floor(word / base);
    scale /= base;
  }
  return values;
}

function artifactFilename(name, rawStart) {
  const chunkIndex = (rawStart - 1) / RAW_CHUNK_SIZE;
  requireInteger(chunkIndex, 0, "artifact chunk index");
  return path.join(ARTIFACTS, `${name}.${String(chunkIndex).padStart(5, "0")}.bin`);
}

function encodeArtifact(rawStart, rawCount, rankStart, bitset) {
  const firstRank = Math.ceil((rankStart + 1) / BASE_STRIDE) * BASE_STRIDE;
  const checkpoints = [], gaps = [];
  let rankEnd = rankStart, nextCheckpointRank = firstRank, previous = 0;
  for (let byte = 0; byte < bitset.length; byte += 1) {
    for (let word = bitset[byte]; word; word &= word - 1) {
      rankEnd += 1;
      if (rankEnd !== nextCheckpointRank) continue;
      const offset = byte * 8 + 31 - Math.clz32(word & -word);
      checkpoints.push(rawStart + offset);
      gaps.push(offset - previous);
      previous = offset;
      nextCheckpointRank += BASE_STRIDE;
    }
  }
  const bits = bitWidth(maximum(gaps));
  const packed = packValues(gaps, bits);
  const output = new Uint8Array(ARTIFACT_HEADER_SIZE + packed.byteLength);
  const view = new DataView(output.buffer);
  writeMagic(output, ARTIFACT_MAGIC);
  view.setUint32(4, rawStart, true);
  view.setUint32(8, rawCount, true);
  view.setUint32(12, rankStart, true);
  view.setUint32(16, rankEnd, true);
  view.setUint32(20, checkpoints.length, true);
  view.setUint8(24, bits);
  output.set(packed, ARTIFACT_HEADER_SIZE);
  return {bytes: output, artifact: {rawStart, rawCount, rankStart, rankEnd, firstRank, checkpoints}};
}

function decodeArtifact(filename) {
  const bytes = fs.readFileSync(filename);
  if (
    bytes.byteLength < ARTIFACT_HEADER_SIZE ||
    readMagic(bytes) !== ARTIFACT_MAGIC
  ) {
    throw new Error(`invalid admissibility artifact: ${filename}`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rawStart = view.getUint32(4, true);
  const rawCount = view.getUint32(8, true);
  const rankStart = view.getUint32(12, true);
  const rankEnd = view.getUint32(16, true);
  const checkpointCount = view.getUint32(20, true);
  const bits = view.getUint8(24);
  if (
    rawStart < 1 || rawCount !== RAW_CHUNK_SIZE ||
    rankEnd < rankStart || rankEnd - rankStart > rawCount || bits > 32
  ) {
    throw new Error(`invalid admissibility artifact header: ${filename}`);
  }
  const expectedFirstRank = Math.ceil((rankStart + 1) / BASE_STRIDE) * BASE_STRIDE;
  const expectedCount = expectedFirstRank > rankEnd
    ? 0
    : Math.floor((rankEnd - expectedFirstRank) / BASE_STRIDE) + 1;
  if (checkpointCount !== expectedCount) {
    throw new Error(`invalid admissibility artifact ranks: ${filename}`);
  }
  const offsets = unpackValues(bytes.subarray(ARTIFACT_HEADER_SIZE), checkpointCount, bits);
  let previous = -1;
  for (let index = 0; index < offsets.length; index += 1) {
    const offset = offsets[index] + (index === 0 ? 0 : previous);
    if (offset <= previous || offset >= rawCount) {
      throw new Error(`invalid admissibility artifact offsets: ${filename}`);
    }
    previous = offset;
    offsets[index] = rawStart + offset;
  }
  return {
    rawStart,
    rawCount,
    rankStart,
    rankEnd,
    firstRank: expectedFirstRank,
    checkpoints: offsets,
  };
}

function writeAtomic(filename, bytes) {
  fs.mkdirSync(path.dirname(filename), {recursive: true});
  const temporary = path.join(path.dirname(filename), `_${path.basename(filename)}.${process.pid}.tmp`);
  fs.writeFileSync(temporary, bytes);
  fs.renameSync(temporary, filename);
}

function readCachedCheckpoints(name, segments, maximumRank) {
  fs.mkdirSync(ARTIFACTS, {recursive: true});
  const filenames = fs.readdirSync(ARTIFACTS)
    .filter((filename) => filename.startsWith(`${name}.`) && filename.endsWith(".bin"))
    .sort()
    .map((filename) => path.join(ARTIFACTS, filename));
  let nextRaw = 1;
  let rankEnd = 0;
  for (const filename of filenames) {
    const artifact = decodeArtifact(filename);
    if (artifact.rawStart !== nextRaw || artifact.rankStart !== rankEnd) {
      throw new Error(`noncontiguous admissibility artifact: ${filename}`);
    }
    collectCheckpoints(segments, artifact);
    nextRaw += artifact.rawCount;
    rankEnd = artifact.rankEnd;
    if (rankEnd >= maximumRank) break;
  }
  return {nextRaw, rankEnd};
}

function collectCheckpoints(segments, artifact) {
  for (const {startRank, stride, checkpoints} of segments) {
    const first = Math.max(0, Math.ceil((artifact.firstRank - startRank) / stride));
    const last = Math.min(checkpoints.length - 1, Math.floor((artifact.rankEnd - startRank) / stride));
    for (let index = first; index <= last; index += 1) {
      const rank = startRank + index * stride;
      checkpoints[index] = artifact.checkpoints[(rank - artifact.firstRank) / BASE_STRIDE];
    }
  }
}

function makeSegments(primeIndex) {
  const {maximum, maximumRank} = primeIndex;
  const segments = [];
  let last = maximumRank - maximumRank % BASE_STRIDE;

  // Work back from the last cached rank so the endpoint is always close.
  // The first segment also includes the boundary before raw code 1.
  function prepend(limit, stride) {
    const lower = limit === 0 ? 0 : primeIndex.primeIndex(primeIndex.previousPrime(limit + 1));
    if (lower > last) return;
    const startRank = lower === 0 ? 0 : lower + (last - lower) % stride;
    const count = Math.floor((last - startRank) / stride) + 1;
    segments.unshift({startRank, stride, checkpoints: new Uint32Array(count)});
    last = startRank - BASE_STRIDE;
  }

  // Small factors recur across lookups. Keep them dense and budget about
  // 150,000 checkpoints per encoder for the primes above 100 million.
  const stride = DENSE_STRIDE * Math.ceil(maximumRank / (150_000 * DENSE_STRIDE));
  if (stride > MEDIUM_STRIDE) prepend(100_000_000, stride);
  prepend(Math.min(10_000_000, Math.max(2, Math.floor(maximum / 10))), MEDIUM_STRIDE);
  prepend(0, DENSE_STRIDE);
  return segments;
}

// Center the one-byte gaps on each block's mean. A rare outlier starts
// afresh with an absolute code, leaving the surrounding gaps byte-aligned.
function encodeBundle(maximumRank, segments) {
  const blockSize = 8192;
  const count = segments.reduce((sum, {checkpoints}) => sum + checkpoints.length, 0);
  const blocks = segments.reduce((sum, {checkpoints}) => sum + Math.ceil(checkpoints.length / blockSize), 0);
  const output = new Uint8Array(BUNDLE_HEADER_SIZE + blocks * SEGMENT_HEADER_SIZE + count * 5);
  const view = new DataView(output.buffer);
  writeMagic(output, BUNDLE_MAGIC);
  view.setUint32(4, maximumRank, true);
  view.setUint32(8, blocks, true);
  view.setUint32(12, count, true);
  let offset = BUNDLE_HEADER_SIZE;
  for (const {startRank, stride, checkpoints} of segments) {
    for (let first = 0; first < checkpoints.length; first += blockSize) {
      const codes = checkpoints.subarray(first, first + blockSize);
      const span = codes.at(-1) - codes[0];
      const mean = codes.length === 1 ? 0 : Math.round(span / (codes.length - 1));
      const base = Math.max(0, mean - 127);
      view.setUint32(offset, startRank + first * stride, true);
      view.setUint32(offset + 4, stride, true);
      view.setUint32(offset + 8, codes.length, true);
      view.setUint32(offset + 12, base, true);
      view.setUint32(offset + 16, codes[0], true);
      offset += SEGMENT_HEADER_SIZE;
      for (let i = 1; i < codes.length; i += 1) {
        const residual = codes[i] - codes[i - 1] - base;
        if (residual >= 0 && residual < 255) {
          output[offset++] = residual;
        } else {
          output[offset++] = 255;
          view.setUint32(offset, codes[i], true);
          offset += 4;
        }
      }
    }
  }
  return output.subarray(0, offset);
}

function extendArtifacts(name, primeIndex, segments, {nextRaw, rankEnd}) {
  const started = performance.now(), firstRaw = nextRaw;
  while (rankEnd < primeIndex.maximumRank) {
    if (nextRaw > primeIndex.maximum) throw new Error(`${name}: exhausted raw codes`);
    const estimate = (primeIndex.maximumRank - rankEnd) * RAW_PER_RANK[name];
    const rawCount = Math.ceil(estimate / RAW_CHUNK_SIZE) * RAW_CHUNK_SIZE;
    const end = Math.min(primeIndex.maximum, nextRaw + rawCount - 1);
    const bits = admissibleCodes(name, primeIndex, nextRaw, end);
    let offset = 0;
    while (nextRaw <= end && rankEnd < primeIndex.maximumRank) {
      const count = Math.min(RAW_CHUNK_SIZE, end - nextRaw + 1);
      const bytes = Math.ceil(count / 8);
      const encoded = encodeArtifact(nextRaw, count, rankEnd, bits.subarray(offset, offset + bytes));
      // Only whole chunks can be reused when increasing the cutoff.
      if (count === RAW_CHUNK_SIZE) writeAtomic(artifactFilename(name, nextRaw), encoded.bytes);
      collectCheckpoints(segments, encoded.artifact);
      rankEnd = encoded.artifact.rankEnd;
      nextRaw += count;
      offset += bytes;
    }
  }
  const elapsed = (performance.now() - started) / 1000;
  const rate = Math.round((nextRaw - firstRaw) / elapsed);
  console.log(`${name}: completed in ${elapsed.toFixed(2)}s at ${rate.toLocaleString()} raw/s`);
}

function generateIndexes({primeIndexPath, outputDirectory, names}) {
  const primeIndex = readPrimeIndex(primeIndexPath);
  for (const name of names) {
    const segments = makeSegments(primeIndex);
    const cached = readCachedCheckpoints(name, segments, primeIndex.maximumRank);
    if (cached.rankEnd < primeIndex.maximumRank) {
      extendArtifacts(name, primeIndex, segments, cached);
    } else {
      console.log(`${name}: reused ${cached.nextRaw - 1} raw codes (${cached.rankEnd} admissible)`);
    }
    const bundle = encodeBundle(primeIndex.maximumRank, segments);
    const output = path.join(outputDirectory, `${name}_admissible.bin.gz`);
    const compressed = gzipSync(bundle, {level: 9});
    writeAtomic(output, compressed);
    const description = segments.map(
      ({stride, checkpoints}) => `stride ${stride} × ${checkpoints.length.toLocaleString()}`,
    ).join(", ");
    console.log(`${name}: ${compressed.byteLength.toLocaleString()} bytes; ${description}`);
  }
}

function runWorker(options) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {workerData: options});
    worker.once("error", reject);
    worker.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`admissibility worker exited with code ${code}`));
    });
  });
}

async function main([primeIndexPath, outputDirectory, workerArgument, ...requested]) {
  if (!primeIndexPath || !outputDirectory) {
    throw new Error("usage: generate_admissibility_data.js PRIME_INDEX OUTPUT_DIRECTORY WORKERS ENCODER...");
  }
  const workers = Number(workerArgument), names = [...new Set(requested)];
  requireInteger(workers, 0, "worker count");
  if (!names.length || names.some((name) => !Object.hasOwn(RAW_PER_RANK, name))) {
    throw new Error("no encoders selected");
  }
  // Each encoder builds its own low-code order once and writes disjoint files.
  const count = Math.min(workers || availableParallelism(), availableParallelism(), names.length);
  if (count === 1) return generateIndexes({primeIndexPath, outputDirectory, names});
  const batches = Array.from({length: count}, () => []);
  names.forEach((name, i) => batches[i % count].push(name));
  await Promise.all(batches.map((batch) => runWorker({primeIndexPath, outputDirectory, names: batch})));
}

if (isMainThread) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.stack ?? String(error));
    process.exitCode = 1;
  });
} else {
  generateIndexes(workerData);
}
