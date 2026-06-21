import {
  boundedMultiplyPower, boundedPrimePowerProduct, cacheIntegerValue,
} from "../natural_number_encoding.js";

const ORDINAL_KIND = "transfinitary-veblen-ordinal", MATRIX_KIND = "transfinitary-veblen-matrix";

const normalizedMatrices = new WeakSet(), canonicalOrdinals = new WeakSet();
const preferredCache = new WeakMap();

function uncheckedMatrix(entries) {
  const value = Object.freeze({
    kind: MATRIX_KIND,
    entries: Object.freeze(entries.map((entry) => Object.freeze(entry))),
  });
  normalizedMatrices.add(value);
  return value;
}

function uncheckedTerm(matrixValue, coefficient) { return Object.freeze({matrix: matrixValue, coefficient}); }

function uncheckedOrdinal(terms) { return Object.freeze({kind: ORDINAL_KIND, terms: Object.freeze(terms)}); }

export const zero = uncheckedOrdinal([]);
const matrixOne = uncheckedMatrix([]);
export const one = uncheckedOrdinal([uncheckedTerm(matrixOne, 1)]);
const two = uncheckedOrdinal([uncheckedTerm(matrixOne, 2)]);

function safeAdd(a, b, name) {
  const value = a + b;
  if (!Number.isSafeInteger(value)) throw new RangeError(`${name} exceeds JavaScript's safe integer range`);
  return value;
}

function safeMultiply(a, b, name) {
  const value = a * b;
  if (!Number.isSafeInteger(value)) throw new RangeError(`${name} exceeds JavaScript's safe integer range`);
  return value;
}

function isOrdinalObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    value.kind === ORDINAL_KIND &&
    Array.isArray(value.terms)
  );
}

function isMatrixObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    value.kind === MATRIX_KIND &&
    Array.isArray(value.entries)
  );
}

function asOrdinal(value) {
  if (Number.isSafeInteger(value) && value >= 0) return finite(value);
  if (isOrdinalObject(value)) return value;
  if (value !== null && typeof value === "object" && Array.isArray(value.terms)) return fromTerms(value.terms);
  throw new TypeError("expected a Transfinitary Veblen ordinal");
}

function asMatrix(value) {
  if (isMatrixObject(value)) return value;
  if (Array.isArray(value)) return matrix(value);
  if (value !== null && typeof value === "object" && Array.isArray(value.entries)) return matrix(value.entries);
  throw new TypeError("expected a Transfinitary Veblen matrix");
}

function readEntry(raw) {
  if (Array.isArray(raw) && raw.length === 2) return {position: raw[0], value: raw[1]};
  if (raw !== null && typeof raw === "object") return {position: raw.position, value: raw.value};
  throw new TypeError("matrix entry must be [position, value] or an object");
}

function readTerm(raw) {
  if (Array.isArray(raw) && raw.length === 2) return {matrix: raw[0], coefficient: raw[1]};
  if (raw !== null && typeof raw === "object") return {matrix: raw.matrix ?? raw.entries, coefficient: raw.coefficient ?? 1};
  throw new TypeError("normal-form term must be [matrix, coefficient] or an object");
}

function ordinalEquals(left, right) {
  const a = asOrdinal(left), b = asOrdinal(right);
  if (a.terms.length !== b.terms.length) return false;
  for (let i = 0; i < a.terms.length; i += 1) {
    const at = a.terms[i], bt = b.terms[i];
    if (at.coefficient !== bt.coefficient || !matrixEquals(at.matrix, bt.matrix)) return false;
  }
  return true;
}

function matrixEquals(left, right) {
  const a = asMatrix(left), b = asMatrix(right);
  if (a.entries.length !== b.entries.length) return false;
  for (let i = 0; i < a.entries.length; i += 1) {
    const [ap, av] = a.entries[i], [bp, bv] = b.entries[i];
    if (!ordinalEquals(ap, bp) || !ordinalEquals(av, bv)) return false;
  }
  return true;
}

function matrix(entries = []) {
  const source = isMatrixObject(entries)
    ? entries.entries
    : entries && typeof entries === "object" && !Array.isArray(entries) && Array.isArray(entries.entries)
      ? entries.entries
      : entries;

  const normalized = [];
  for (const raw of source) {
    const {position, value} = readEntry(raw), entryPosition = canonicalizeOrdinal(asOrdinal(position));
    const entryValue = canonicalizeOrdinal(asOrdinal(value));
    if (isZero(entryValue)) continue;
    if (normalized.some(([seenPosition]) => compareOrdinal(seenPosition, entryPosition) === 0)) {
      throw new RangeError("matrix positions must be distinct");
    }
    normalized.push([entryPosition, entryValue]);
  }

  normalized.sort((a, b) => -compareOrdinal(a[0], b[0]));
  return uncheckedMatrix(normalized);
}

function fromTerms(terms = []) {
  const grouped = [];
  for (const raw of terms) {
    const parsed = readTerm(raw), termMatrix = asMatrix(parsed.matrix);
    if (!isPreferredMatrix(termMatrix)) throw new RangeError("ordinal is not in preferred transfinitary Veblen normal form");

    const existingIndex = grouped.findIndex((item) => compareMatrix(item.matrix, termMatrix) === 0);
    if (existingIndex === -1) {
      grouped.push(uncheckedTerm(termMatrix, parsed.coefficient));
    } else {
      const existing = grouped[existingIndex];
      grouped[existingIndex] = uncheckedTerm(
        existing.matrix,
        safeAdd(existing.coefficient, parsed.coefficient, "coefficient"),
      );
    }
  }

  if (grouped.length === 0) return zero;

  grouped.sort((a, b) => -compareMatrix(a.matrix, b.matrix));
  const result = uncheckedOrdinal(grouped);
  if (grouped.every(({matrix}) => normalizedMatrices.has(matrix))) canonicalOrdinals.add(result);
  return result;
}

function finite(n) { return n === 0 ? zero : uncheckedOrdinal([uncheckedTerm(matrixOne, n)]); }

function matrixTerm(matrixValue = matrixOne, coefficient = 1) { return uncheckedTerm(matrix(matrixValue), coefficient); }

export function principal(entries = [], coefficient = 1) { return fromTerms([matrixTerm(matrix(entries), coefficient)]); }

export function createEncoder(primeIndex) {
  const ordinalCache = new Map(), naturalCache = new WeakMap();

  function splitColumnFactorIndex(sourceIndex) {
    let positionCode = 1, topTermIndex = 1;
    for (const [sourcePrime, exponent] of primeIndex.factorize(sourceIndex)) {
      const sourcePrimeIndex = primeIndex.primeIndex(sourcePrime);
      const childIndex = sourcePrimeIndex % 2 === 0 ? sourcePrimeIndex / 2 : (sourcePrimeIndex + 1) / 2;
      const childPrime = primeIndex.primeAtIndex(childIndex);
      if (sourcePrimeIndex % 2 === 0) {
        topTermIndex *= childPrime ** exponent;
      } else {
        positionCode *= childPrime ** exponent;
      }
    }
    return [positionCode, topTermIndex];
  }

  function ordinal(n) {
    const cached = ordinalCache.get(n);
    if (cached !== undefined) return cached;

    const terms = primeIndex.factorize(n).map(([prime, coefficient]) => {
      const entryCodes = new Map();
      for (const [sourcePrime, exponent] of primeIndex.factorize(primeIndex.primeIndex(prime))) {
        const [positionCode, topTermIndex] = splitColumnFactorIndex(primeIndex.primeIndex(sourcePrime));
        const topTermPrime = primeIndex.primeAtIndex(topTermIndex);
        entryCodes.set(positionCode, (entryCodes.get(positionCode) ?? 1) * topTermPrime ** exponent);
      }
      const entries = Array.from(
        entryCodes,
        ([positionCode, valueCode]) => [ordinal(positionCode), ordinal(valueCode)],
      );
      return uncheckedTerm(repairFixedPointTail(matrix(entries)), coefficient);
    });
    const value = terms.length === 1 ? uncheckedOrdinal(terms) : fromTerms(terms);
    if (terms.length === 1) canonicalOrdinals.add(value);
    return cacheIntegerValue(ordinalCache, n, value);
  }

  function encodeIndexPart(code, even) {
    if (code === null) return null;
    let encoded = 1;
    for (const [prime, exponent] of primeIndex.factorize(code)) {
      const childIndex = primeIndex.primeIndex(prime), sourceIndex = 2 * childIndex - (even ? 0 : 1);
      encoded = boundedPrimePowerProduct(encoded, sourceIndex, exponent, primeIndex);
      if (encoded === null) return null;
    }
    return encoded;
  }

  function encodeColumnFactorIndex(positionCode, topTermIndex) {
    const oddPart = encodeIndexPart(positionCode, false), evenPart = encodeIndexPart(topTermIndex, true);
    if (oddPart === null || evenPart === null) return null;
    return boundedMultiplyPower(oddPart, evenPart, 1, primeIndex.maximum);
  }

  function encodeValueCodeAtPosition(code, positionCode) {
    if (code === null || positionCode === null) return null;
    let encoded = 1;
    for (const [prime, exponent] of primeIndex.factorize(code)) {
      const topTermIndex = primeIndex.primeIndex(prime);
      const sourceIndex = encodeColumnFactorIndex(positionCode, topTermIndex);
      encoded = boundedPrimePowerProduct(encoded, sourceIndex, exponent, primeIndex);
      if (encoded === null) return null;
    }
    return encoded;
  }

  function indexFromMatrix(matrixValue) {
    const value = matrix(asMatrix(matrixValue).entries);
    if (!isPreferredMatrix(value)) return null;

    let index = 1;
    for (const [position, entryOrdinal] of undoFixedPointTailRepair(value).entries) {
      const encoded = encodeValueCodeAtPosition(natural(entryOrdinal), natural(position));
      if (encoded === null) return null;
      index = boundedMultiplyPower(index, encoded, 1, primeIndex.maximum);
      if (index === null) return null;
    }
    return index;
  }

  function natural(value) {
    const input = asOrdinal(value), cached = naturalCache.get(input);
    if (cached !== undefined) return cached;
    const ordinalValue = canonicalizeOrdinal(input);

    let n = 1;
    for (const {matrix: matrixValue, coefficient} of ordinalValue.terms) {
      n = boundedPrimePowerProduct(n, indexFromMatrix(matrixValue), coefficient, primeIndex);
      if (n === null) break;
    }
    naturalCache.set(input, n);
    return n;
  }

  return Object.freeze({ordinal, natural});
}

function isZero(ordinal) { return asOrdinal(ordinal).terms.length === 0; }

function isOne(ordinal) { return asFiniteNat(ordinal) === 1; }

function isMatrixOne(matrixValue) { return asMatrix(matrixValue).entries.length === 0; }

function asFiniteNat(ordinal) {
  const value = asOrdinal(ordinal);
  if (isZero(value)) return 0;
  if (value.terms.length !== 1) return null;
  const [only] = value.terms;
  return isMatrixOne(only.matrix) ? only.coefficient : null;
}

function canonicalizeOrdinal(ordinal) {
  const value = asOrdinal(ordinal);
  if (isZero(value)) return zero;
  return canonicalOrdinals.has(value) ? value : fromTerms(value.terms);
}

function ordinalFromMatrixUnchecked(matrixValue) { return uncheckedOrdinal([uncheckedTerm(asMatrix(matrixValue), 1)]); }

function principalFromMatrix(matrixValue) { return fromTerms([matrixTerm(matrixValue, 1)]); }

function matrixOrdinalValue(matrixValue) {
  const value = asMatrix(matrixValue);
  if (isPreferredMatrix(value)) return principalFromMatrix(value);

  const rawOrdinal = ordinalFromMatrixUnchecked(value);
  for (const [, entryValue] of value.entries) { if (compareOrdinal(entryValue, rawOrdinal) === 0) return entryValue; }
  throw new RangeError("matrix descriptor is not preferred and is not a fixed-point alias");
}

function entryValue(entries, position) {
  for (const [entryPosition, value] of entries) { if (compareOrdinal(entryPosition, position) === 0) return value; }
  return zero;
}

function withEntry(entries, position, value) {
  const entryPosition = asOrdinal(position), entryValueToSet = asOrdinal(value), replaced = [];
  let found = false;

  for (const [currentPosition, currentValue] of entries) {
    if (compareOrdinal(currentPosition, entryPosition) === 0) {
      found = true;
      if (!isZero(entryValueToSet)) replaced.push([entryPosition, entryValueToSet]);
    } else {
      replaced.push([currentPosition, currentValue]);
    }
  }

  if (!found && !isZero(entryValueToSet)) replaced.push([entryPosition, entryValueToSet]);
  return matrix(replaced);
}

function withoutFiniteTail(ordinal) {
  const value = asOrdinal(ordinal), terms = value.terms.slice();
  if (terms.length === 0 || !isMatrixOne(terms[terms.length - 1].matrix)) return {core: value, tail: 0};
  const tail = terms.pop().coefficient;
  return {core: terms.length === 0 ? zero : fromTerms(terms), tail};
}

function withFiniteTail(core, tail) {
  if (tail === 0) return core;
  return fromTerms([...core.terms, uncheckedTerm(matrixOne, tail)]);
}

function repairFixedPointTail(matrixValue) {
  const value = asMatrix(matrixValue), active = entryValue(value.entries, zero);
  const {core, tail} = withoutFiniteTail(active);
  const coreMatrix = tail === 0 ? value : withEntry(value.entries, zero, core);
  if (!isPreferredMatrix(coreMatrix)) {
    const repaired = withEntry(value.entries, zero, withFiniteTail(core, tail + 1));
    if (!isPreferredMatrix(repaired)) {
      throw new RangeError("could not repair raw matrix descriptor into preferred normal form");
    }
    return repaired;
  }
  if (tail !== 0 && !isPreferredMatrix(value)) {
    throw new RangeError("raw matrix descriptor is not preferred and has no active finite-tail repair");
  }
  return value;
}

function undoFixedPointTailRepair(matrixValue) {
  const value = matrix(asMatrix(matrixValue).entries), active = entryValue(value.entries, zero);
  if (isZero(active)) return value;

  const {core, tail} = withoutFiniteTail(active);
  if (tail < 1) return value;
  const coreMatrix = withEntry(value.entries, zero, core);
  return isPreferredMatrix(coreMatrix)
    ? value
    : withEntry(value.entries, zero, withFiniteTail(core, tail - 1));
}

function withoutEntry(entries, position) { return withEntry(entries, position, zero); }

function compareLesserRemainder(entries, start, greaterOrdinal) {
  for (let index = start; index < entries.length; index += 1) {
    const [, value] = entries[index];
    const order = compareOrdinal(value, greaterOrdinal);
    if (order < 0) continue;
    return order > 0 || index + 1 < entries.length ? 1 : 0;
  }
  return -1;
}

function compareMatrix(a, b) {
  if (a === b) return 0;
  let left = asMatrix(a), right = asMatrix(b);
  if (needsMatrixCanonicalization(left)) left = matrix(left.entries);
  if (needsMatrixCanonicalization(right)) right = matrix(right.entries);

  const length = Math.min(left.entries.length, right.entries.length);
  for (let index = 0; index < length; index += 1) {
    const [leftPosition, leftValue] = left.entries[index], [rightPosition, rightValue] = right.entries[index];
    const positionOrder = compareOrdinal(leftPosition, rightPosition);
    if (positionOrder < 0) return compareLesserRemainder(left.entries, index, ordinalFromMatrixUnchecked(right));
    if (positionOrder > 0) return -compareLesserRemainder(right.entries, index, ordinalFromMatrixUnchecked(left));

    const valueOrder = compareOrdinal(leftValue, rightValue);
    if (valueOrder < 0) return compareLesserRemainder(left.entries, index + 1, ordinalFromMatrixUnchecked(right));
    if (valueOrder > 0) return -compareLesserRemainder(right.entries, index + 1, ordinalFromMatrixUnchecked(left));
  }
  return Math.sign(left.entries.length - right.entries.length);
}

function compareOrdinal(a, b) {
  const left = asOrdinal(a), right = asOrdinal(b);
  if (left === right) return 0;
  const length = Math.min(left.terms.length, right.terms.length);
  for (let i = 0; i < length; i += 1) {
    const a = left.terms[i], b = right.terms[i];
    const order = compareMatrix(a.matrix, b.matrix);
    if (order !== 0) return order;
    if (a.coefficient !== b.coefficient) return a.coefficient < b.coefficient ? -1 : 1;
  }
  return Math.sign(left.terms.length - right.terms.length);
}

function needsMatrixCanonicalization(value) {
  if (normalizedMatrices.has(value)) return false;
  let previousPosition = null;
  for (const [position, entryOrdinal] of value.entries) {
    if (isZero(entryOrdinal)) return true;
    if (previousPosition !== null && compareOrdinal(previousPosition, position) <= 0) return true;
    previousPosition = position;
  }
  return false;
}

function isPreferredMatrix(matrixValue) {
  const cached = preferredCache.get(matrixValue);
  if (cached !== undefined) return cached;
  const value = asMatrix(matrixValue), ordinal = ordinalFromMatrixUnchecked(value);
  const result = value.entries.every(
    ([position, entryOrdinal]) =>
      compareOrdinal(position, ordinal) < 0 && compareOrdinal(entryOrdinal, ordinal) < 0,
  );
  if (normalizedMatrices.has(value)) preferredCache.set(value, result);
  return result;
}

function matrixToLatex(matrixValue) {
  const value = asMatrix(matrixValue);
  // Raw descriptors may need their position order and contents normalized for comparison.
  const belowFixedPoint = normalizedMatrices.has(value) ? undefined : compareMatrix(value, gammaFixedPointMatrix) < 0;
  if (belowFixedPoint !== false) {
    const binary = isBinaryMatrix(value), gamma = binary ? null : gammaSubscript(value);
    if ((binary || gamma !== null) && (belowFixedPoint ?? (compareMatrix(value, gammaFixedPointMatrix) < 0))) {
      return binary ? binaryFragmentToLatex(value) : `\\Gamma_{${toLatex(gamma)}}`;
    }
  }

  const top = value.entries.map(([, entryOrdinal]) => toLatex(entryOrdinal)).join("&");
  const bottom = value.entries.map(([position]) => toLatex(position)).join("&");
  return `\\begin{pmatrix}${top}\\\\${bottom}\\end{pmatrix}`;
}

function isBinaryMatrix(matrixValue) {
  return asMatrix(matrixValue).entries.every(
    ([position]) => compareOrdinal(position, zero) === 0 || compareOrdinal(position, one) === 0,
  );
}

function gammaSubscript(matrixValue) {
  const entries = asMatrix(matrixValue).entries;
  if (compareOrdinal(entryValue(entries, two), one) !== 0) return null;
  if (!isZero(entryValue(entries, one))) return null;
  const gamma = entryValue(entries, zero), expectedEntries = isZero(gamma) ? 1 : 2;
  return entries.length === expectedEntries ? gamma : null;
}

function binaryFragmentToLatex(matrixValue) {
  const entries = asMatrix(matrixValue).entries, gamma = entryValue(entries, zero);
  const beta = entryValue(entries, one);

  if (isZero(beta)) {
    if (isZero(gamma)) return "1";
    if (isOne(gamma)) return "\\omega";
    return `\\omega^{${toLatex(gamma)}}`;
  }

  const betaNat = asFiniteNat(beta);
  if (betaNat === 1) return `\\varepsilon_{${toLatex(gamma)}}`;
  if (betaNat === 2) return `\\zeta_{${toLatex(gamma)}}`;
  return `\\varphi_{${toLatex(beta)}}(${toLatex(gamma)})`;
}

export function toLatex(ordinal) {
  const value = asOrdinal(ordinal);
  if (isZero(value)) return "0";

  const parts = [];
  for (const {matrix: matrixValueForTerm, coefficient} of value.terms) {
    if (isMatrixOne(matrixValueForTerm)) {
      parts.push(String(coefficient));
      continue;
    }

    const rendered = matrixToLatex(matrixValueForTerm);
    parts.push(coefficient > 1 ? `${rendered}${coefficient}` : rendered);
  }
  return parts.join("+");
}

export function predecessor(ordinal) {
  const ordinalValue = asOrdinal(ordinal), last = ordinalValue.terms.at(-1);
  if (last === undefined || !isMatrixOne(last.matrix)) return null;

  const terms = ordinalValue.terms.slice(0, -1);
  if (last.coefficient > 1) terms.push(uncheckedTerm(matrixOne, last.coefficient - 1));
  return fromTerms(terms);
}

export function isLimit(ordinal) {
  const last = asOrdinal(ordinal).terms.at(-1);
  return last !== undefined && !isMatrixOne(last.matrix);
}

function addFinite(ordinal, amount) {
  const value = asOrdinal(ordinal);
  if (amount === 0) return value;
  return fromTerms([...value.terms, uncheckedTerm(matrixOne, amount)]);
}

function multiplyPrincipalValue(ordinal, coefficient) {
  const value = asOrdinal(ordinal);
  if (coefficient === 0 || isZero(value)) return zero;
  if (value.terms.length !== 1) throw new RangeError("expected a principal ordinal value");
  const [only] = value.terms;
  return fromTerms([uncheckedTerm(only.matrix, safeMultiply(only.coefficient, coefficient, "coefficient"))]);
}

function splitLastUnit(ordinal) {
  const value = asOrdinal(ordinal), prefixTerms = value.terms.slice();
  const last = prefixTerms[prefixTerms.length - 1];
  const active = uncheckedOrdinal([uncheckedTerm(last.matrix, 1)]);

  if (last.coefficient === 1) {
    prefixTerms.pop();
  } else {
    prefixTerms[prefixTerms.length - 1] = uncheckedTerm(last.matrix, last.coefficient - 1);
  }

  return {prefixTerms, active};
}

function appendToPrefix(prefixTerms, suffix) {
  const tail = asOrdinal(suffix);
  return fromTerms([...prefixTerms, ...tail.terms]);
}

function leastEntry(matrixValue) {
  const entries = asMatrix(matrixValue).entries;
  return entries.length === 0 ? null : entries[entries.length - 1];
}

function activeOnlyMatrix(entries) { return entries.every(([position]) => isZero(position)); }

function lowerContextStep(contextEntries, argument, n) {
  const context = matrix(contextEntries), lowest = leastEntry(context);
  if (lowest === null) return matrixOrdinalValue([[zero, argument]]);

  const [position, value] = lowest, nextValue = isLimit(value) ? fsAt(value, n) : predecessor(value);
  if (nextValue === null) throw new RangeError("context entry is neither successor nor limit");

  const base = withEntry(context.entries, position, nextValue), positionPredecessor = predecessor(position);
  if (positionPredecessor !== null) return matrixOrdinalValue(withEntry(base.entries, positionPredecessor, argument));

  if (isLimit(position)) {
    const positionAtN = fsAt(position, n);
    return matrixOrdinalValue(withEntry(base.entries, positionAtN, argument));
  }

  throw new RangeError("context position is neither zero, successor, nor limit");
}

function contextIsLimit(contextEntries) {
  const lowest = leastEntry(matrix(contextEntries));
  if (lowest === null) return false;
  const [position, value] = lowest;
  return isLimit(value) || isLimit(position);
}

function iterateLowerContext(contextEntries, seed, n) {
  if (contextIsLimit(contextEntries)) return lowerContextStep(contextEntries, seed, n);

  let current = asOrdinal(seed);
  for (let i = 0; i < n; i += 1) { current = lowerContextStep(contextEntries, current, n); }
  return current;
}

function iterateLowerCoordinate(baseEntries, lowerPosition, n) {
  let current = zero;
  for (let i = 0; i < n; i += 1) { current = matrixOrdinalValue(withEntry(baseEntries, lowerPosition, current)); }
  return current;
}

function fsPrincipal(matrixValue, n) {
  const value = asMatrix(matrixValue);
  if (isMatrixOne(value)) throw new RangeError("1 has no fundamental sequence");

  const [position, entryOrdinal] = leastEntry(value);
  if (isLimit(entryOrdinal)) return matrixOrdinalValue(withEntry(value.entries, position, fsAt(entryOrdinal, n)));

  const entryPredecessor = predecessor(entryOrdinal);
  if (entryPredecessor === null) throw new RangeError("matrix entry is neither successor nor limit");

  const base = withEntry(value.entries, position, entryPredecessor);
  if (isZero(position)) {
    if (activeOnlyMatrix(value.entries)) return multiplyPrincipalValue(matrixOrdinalValue(base), n);

    const contextEntries = withoutEntry(value.entries, zero).entries;
    const seed = addFinite(matrixOrdinalValue(base), 1);
    return iterateLowerContext(contextEntries, seed, n);
  }

  const positionPredecessor = predecessor(position);
  if (positionPredecessor !== null) return iterateLowerCoordinate(base.entries, positionPredecessor, n);

  if (isLimit(position)) {
    const positionAtN = fsAt(position, n);
    return matrixOrdinalValue(withEntry(base.entries, positionAtN, one));
  }

  throw new RangeError("matrix position is neither zero, successor, nor limit");
}

export function fsAt(ordinal, n) {
  const value = asOrdinal(ordinal);
  if (!isLimit(value)) throw new RangeError("fsAt requires a nonzero limit ordinal");

  const {prefixTerms, active} = splitLastUnit(value);
  if (prefixTerms.length > 0 || !ordinalEquals(active, value)) return appendToPrefix(prefixTerms, fsAt(active, n));

  const [only] = value.terms;
  return fsPrincipal(only.matrix, n);
}

const gammaFixedPointMatrix = matrix([[two, one], [one, one]]);
