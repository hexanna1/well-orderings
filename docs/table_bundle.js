import {encoders} from "./encoders.js";
import {PrimeIndex} from "./natural_number_encoding.js";
import {computeOrdinalRanks} from "./table_ordinal_order.js";

const bundleHeaderSize = 12, tableHeaderSize = 6, heightRunSize = 3;
const primeBlockSize = 32768;
const denseSegments = Object.freeze([Object.freeze({startRank: 0, stride: 1, checkpointOffset: 0})]);

function readAdmissibility(bytes, offset, maximumCode, rowCount) {
  const checkpoints = new Uint32Array(rowCount + 1);
  let rank = 0;
  for (let code = 1; code <= maximumCode; code += 1) {
    // A raw code and its odd part differ only by a finite tail.
    const powerOfTwo = (code & -code) >>> 0, index = (code / powerOfTwo) >>> 1;
    if (bytes[offset + (index >>> 3)] & (1 << (index & 7))) checkpoints[++rank] = code;
  }
  return Object.freeze({maximumRank: rowCount, segments: denseSegments, checkpoints});
}

export function decodeTableBundle(buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  const maximum = view.getUint32(4, true), rowCount = view.getUint32(8, true);
  const sections = new Map(), cachedTables = new Map();
  const blockCount = Math.floor(maximum / primeBlockSize) + 1;
  const counts = new Uint32Array(blockCount + 1);
  let offset = bundleHeaderSize;
  for (let block = 0; block < blockCount; block += 1) {
    counts[block + 1] = counts[block] + view.getUint16(offset, true);
    offset += 2;
  }
  const primeIndex = new PrimeIndex(maximum, primeBlockSize, counts);
  for (const {name} of encoders) {
    const maximumCode = view.getUint32(offset, true);
    const heightRuns = view.getUint16(offset + 4, true);
    const heightOffset = offset + tableHeaderSize;
    const admissibilityOffset = heightOffset + heightRunSize * heightRuns;
    sections.set(name, {heightOffset, admissibilityOffset, maximumCode});
    offset = admissibilityOffset + Math.ceil(maximumCode / 16);
  }

  function table(name, entries) {
    const cached = cachedTables.get(name);
    if (cached !== undefined) return cached;
    const {heightOffset, admissibilityOffset, maximumCode} = sections.get(name);
    const admissibleData = maximumCode === 0 ? undefined
      : readAdmissibility(bytes, admissibilityOffset, maximumCode, rowCount);
    const ordinalRanks = computeOrdinalRanks(name, entries, rowCount, admissibleData?.checkpoints, primeIndex);
    const heightByRank = new Uint8Array(rowCount);
    let rowIndex = 0;
    for (let offset = heightOffset; offset < admissibilityOffset; offset += heightRunSize) {
      const count = view.getUint16(offset, true), height = view.getUint8(offset + 2);
      const end = rowIndex + count;
      while (rowIndex < end) heightByRank[ordinalRanks[rowIndex++]] = height;
    }
    const result = Object.freeze({ordinalRanks, heightByRank, admissibleData});
    cachedTables.set(name, result);
    return result;
  }

  return {table, primeIndex};
}
