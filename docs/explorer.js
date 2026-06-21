import {
  applyPageMetadata, encoderPageTitle, encodersByName, populateEncoderNav, prepareNumberEncoders,
} from "./encoders.js";
import {shouldHandleAppClick} from "./page.js";

const buttonCount = 6, childrenCacheLimit = 128, previewTermLimit = 256;
// Leave room in the render tree for the formula's ancestors.
const formulaTreeDepthLimit = 480, extendedFormulaTreeDepthLimit = 720;
let extendedFormulaDepthSupported;

function rootApproximants(initialValue, nextValue, renderValue = (value) => value) {
  const result = [];
  let value = initialValue;
  for (let index = 0; index < buttonCount; index += 1) {
    if (index > 0) value = nextValue(value);
    result.push(renderValue(value));
  }
  return result;
}

const explorerEntries = [
  {
    name: "cantor", rootLatex: "\\varepsilon_{0}",
    examples: ["4221", "4333333", "5222211122121"],
    rootChildren: (cantor) => rootApproximants(cantor.zero, (value) => cantor.omegaPower(value)),
  },
  {
    name: "binary", rootLatex: "\\Gamma_{0}",
    examples: ["322211", "323312121", "333211202121"],
    rootChildren: (binary) => rootApproximants(binary.zero, (value) => binary.phi(value, binary.zero)),
  },
  {
    name: "finitary", rootLatex: "\\mathrm{SVO}",
    examples: ["332222121121", "332222232212011", "433123221212322211212013222212102001"],
    rootChildren: (finitary) => Array.from(
      {length: buttonCount},
      (_, index) => finitary.veblen(...Array.from({length: index}, () => finitary.zero), finitary.one),
    ),
  },
  {
    name: "transfinitary", rootLatex: "\\mathrm{LVO}",
    examples: ["31322130212", "3132213132211201", "333222212103023222102022"],
    rootChildren: (transfinitary) => rootApproximants(
      transfinitary.zero,
      (value) => transfinitary.principal([[value, transfinitary.one]]),
    ),
  },
  {
    name: "buchholz_1", rootLatex: "\\mathrm{BHO}",
    examples: ["202020211", "22111022111", "312020202010011010002210021002020200000202010011010001"],
    rootChildren: (buchholz1) => rootApproximants(
      buchholz1.psi1(buchholz1.zero),
      (argument) => buchholz1.psi1(argument),
      (argument) => buchholz1.psi0(argument),
    ),
  },
  {
    name: "buchholz", rootLatex: "\\mathrm{BO}",
    examples: ["31101", "4110020100", "421100000000020"],
    rootChildren: (buchholz) => Array.from(
      {length: buttonCount},
      (_, index) => buchholz.psi(0, buchholz.omegaLevel(index)),
    ),
  },
  {
    name: "ebocf", rootLatex: "\\psi_{0}(\\Lambda)",
    examples: [
      "32031002101",
      "321221131100001",
      "5101031110020020012000002000001020000000020000000011000000000002000000000100000000000200000000001000000000002000000000002",
    ],
    rootChildren: (ebocf) => rootApproximants(
      ebocf.zero,
      (level) => ebocf.psi(level, ebocf.zero),
      (level) => ebocf.psi(ebocf.zero, level),
    ),
  },
];
const encoderEntries = explorerEntries.map((entry) => ({
  ...encodersByName[entry.name],
  ...entry,
  latexCache: new WeakMap(),
}));
const encoderMetadata = new Map(encoderEntries.map((entry) => [entry.name, entry]));
const nav = document.getElementById("nav");
const currentNode = document.getElementById("current"), historyNode = document.getElementById("history");
const rows = document.getElementById("rows"), examplesNode = document.getElementById("examples");
const status = document.getElementById("explorer-status");

let currentEncoder = null, currentOrdinal = null, path = [], pathCursor = 0;
let previews = [];
let renderedHistory;
const childrenCache = new Map(), rootChildrenCache = new Map();
const previewTermLimitCache = new WeakMap();

const numberEncoders = await prepareNumberEncoders(status);
for (const encoder of encoderEntries) {
  const {notation, numberEncoder} = numberEncoders[encoder.name];
  encoder.api = notation;
  encoder.numberEncoder = numberEncoder;
}

populateEncoderNav(nav);

nav.addEventListener("click", (event) => {
  if (!shouldHandleAppClick(event)) return;
  const link = event.target.closest("a[data-encoder]");
  if (link === null || !nav.contains(link)) return;
  event.preventDefault();
  navigateToHash(link.hash);
});

for (let index = 0; index < buttonCount; index += 1) {
  const row = document.createElement("div");
  row.className = "row";
  row.dataset.index = String(index);
  rows.appendChild(row);
}

rows.addEventListener("click", (event) => {
  if (!shouldHandleAppClick(event)) return;
  const row = event.target.closest(".row");
  if (row === null || !rows.contains(row)) return;

  event.preventDefault();
  playMove(Number(row.dataset.index));
});

function playMove(index) {
  const next = previews[index];
  if (next === undefined || rows.children[index].hidden) return;

  const futureStep = path[pathCursor];
  if (futureStep?.index === index) {
    pathCursor += 1;
    currentOrdinal = futureStep.ordinal;
  } else {
    path = path.slice(0, pathCursor);
    path.push({index, ordinal: next});
    pathCursor = path.length;
    currentOrdinal = next;
  }

  syncLocationHash();
  render();
}

historyNode.addEventListener("click", (event) => {
  if (!shouldHandleAppClick(event)) return;
  const link = event.target.closest("a[data-prefix]");
  if (link === null || !historyNode.contains(link)) return;
  event.preventDefault();
  const prefix = Number(link.dataset.prefix);
  goToPrefix(prefix === pathCursor && prefix > 0 ? prefix - 1 : prefix);
});

examplesNode.addEventListener("click", (event) => {
  if (!shouldHandleAppClick(event)) return;
  const link = event.target.closest("a.example-link");
  if (link === null || !examplesNode.contains(link)) return;
  event.preventDefault();
  navigateToHash(link.hash);
});

window.addEventListener("hashchange", loadHashState);
window.addEventListener("load", render);
window.addEventListener("keydown", (event) => {
  if (currentEncoder === null || shouldIgnoreNavigationKey(event)) return;
  const key = event.key.toLowerCase();
  if (/^\d$/.test(key)) {
    const index = Number(key);
    if (index < buttonCount) {
      event.preventDefault();
      playMove(index);
    }
  } else if (key === "arrowleft" || key === "p") {
    event.preventDefault();
    stepPathCursor(-1);
  } else if (key === "arrowright" || key === "n") {
    event.preventDefault();
    stepPathCursor(1);
  } else if (key === "f") {
    event.preventDefault();
    goToPrefix(0);
  } else if (key === "l") {
    event.preventDefault();
    goToPrefix(path.length);
  } else if (key === "r") {
    event.preventDefault();
    resetExplorer();
  } else if (key === "backspace") {
    event.preventDefault();
    deleteHistoryStep();
  }
});

loadHashState();

function loadHashState() {
  const state = parseLocationHash(), encoder = state?.encoder ?? encoderEntries[0];
  if (state === null || !applyHashState(state)) {
    currentEncoder = encoder;
    currentOrdinal = null;
    path = [];
    pathCursor = 0;
    replaceHash(state === null ? "" : `#${encoder.name}`);
  }
  currentNode.hidden = historyNode.hidden = rows.hidden = false;
  status.hidden = true;
  render();
}

function parseLocationHash() {
  let text = "";
  try {
    text = window.location.hash ? decodeURIComponent(window.location.hash.slice(1)).trim() : "";
  } catch {
    return null;
  }
  if (text === "") return {encoder: encoderEntries[0], moves: [], cursor: 0};
  const match = /^([^,]+)(?:,([0-9]*)(?:,([0-9]*))?)?$/.exec(text);
  if (match === null) return null;
  const encoder = encoderMetadata.get(match[1]);
  if (encoder === undefined) return null;
  const past = match[2] ?? "", future = match[3] ?? "";
  const moves = [...past, ...future].map((digit) => Number(digit));
  if (moves.some((move) => move >= buttonCount)) return null;
  return {encoder, moves, cursor: past.length};
}

function applyHashState({encoder, moves, cursor}) {
  const nextPath = [];
  let nextOrdinal = null;
  for (const index of moves) {
    const ordinal = nextOrdinal === null
      ? rootChildrenForEncoder(encoder)[index]
      : childrenForEncoder(encoder, nextOrdinal, index, 1)[0];
    if (ordinal === undefined) return false;
    if (!canVisit(ordinal)) break;
    nextPath.push({index, ordinal});
    nextOrdinal = ordinal;
  }

  currentEncoder = encoder;
  path = nextPath;
  pathCursor = Math.max(0, Math.min(path.length, cursor));
  currentOrdinal = pathCursor === 0 ? null : path[pathCursor - 1].ordinal;
  if (path.length !== moves.length) syncLocationHash();
  return true;
}

function goToPrefix(prefix) {
  const nextCursor = Math.max(0, Math.min(path.length, Number(prefix)));
  if (nextCursor === pathCursor) return false;
  pathCursor = nextCursor;
  currentOrdinal = pathCursor === 0 ? null : path[pathCursor - 1].ordinal;
  syncLocationHash();
  render();
  return true;
}

function deleteHistoryStep() {
  if (pathCursor < path.length) {
    path = path.slice(0, pathCursor);
  } else if (pathCursor > 0) {
    path = path.slice(0, pathCursor - 1);
    pathCursor -= 1;
    currentOrdinal = pathCursor === 0 ? null : path[pathCursor - 1].ordinal;
  } else {
    return;
  }
  syncLocationHash();
  render();
}

function stepPathCursor(delta) { return goToPrefix(pathCursor + Number(delta)); }

function resetExplorer() {
  if (currentOrdinal === null && path.length === 0 && pathCursor === 0) return false;
  currentOrdinal = null;
  path = [];
  pathCursor = 0;
  syncLocationHash();
  render();
  return true;
}

function pathMoves() { return path.map((step) => step.index).join(""); }

function syncLocationHash() { replaceHash(compactHash(currentEncoder, pathMoves(), pathCursor)); }

function compactHashAfterMove(moves, index) {
  const futureStep = path[pathCursor];
  if (futureStep?.index === index) {
    return compactHash(currentEncoder, moves, pathCursor + 1);
  }
  const nextMoves = moves.slice(0, pathCursor) + index;
  return compactHash(currentEncoder, nextMoves, nextMoves.length);
}

function compactHash(encoder, moves, prefix) {
  const cursor = Math.max(0, Math.min(moves.length, Number(prefix))), past = moves.slice(0, cursor);
  const future = moves.slice(cursor);
  if (future !== "") return `#${encoder.name},${past},${future}`;
  if (past !== "") return `#${encoder.name},${past}`;
  return `#${encoder.name}`;
}

function replaceHash(hash) {
  const normalizedHash = hash && !hash.startsWith("#") ? `#${hash}` : hash;
  const nextUrl = `${window.location.pathname}${normalizedHash}`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (nextUrl !== currentUrl) { window.history.replaceState(null, "", nextUrl); }
}

function navigateToHash(hash) {
  replaceHash(hash);
  loadHashState();
}

function shouldIgnoreNavigationKey(event) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return true;
  const target = event.target;
  if (!(target instanceof HTMLElement)) return false;
  return (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName));
}

function render() {
  if (currentEncoder === null) return;
  const previousCursor = pathCursor;
  while (!renderCurrent()) {
    if (currentOrdinal === null) {
      delete currentNode.dataset.renderKey;
      currentNode.replaceChildren();
      break;
    }
    pathCursor -= 1;
    path.length = pathCursor;
    currentOrdinal = path.at(-1)?.ordinal ?? null;
  }
  if (pathCursor !== previousCursor) syncLocationHash();

  const moves = pathMoves();
  highlightEncoder(currentEncoder);
  renderHistory(moves);
  renderExamples();

  previews = currentOrdinal === null
    ? rootChildrenForEncoder(currentEncoder)
    : childrenForEncoder(currentEncoder, currentOrdinal);

  for (const row of rows.children) {
    const index = Number(row.dataset.index), child = previews[index];
    const latex = canVisit(child) ? safeToLatex(child) : null;
    row.hidden = latex === null || !renderOption(row, index, moves, latex, safeNatural(child));
    if (row.hidden) {
      delete row.dataset.renderKey;
      row.replaceChildren();
    }
  }
}

function renderCurrent() {
  const root = currentOrdinal === null;
  const latex = root ? currentEncoder.rootLatex : safeToLatex(currentOrdinal);
  if (latex === null) return false;
  const natural = root ? null : safeNatural(currentOrdinal);
  const renderKey = `${latex}:${natural ?? ""}`;
  if (currentNode.dataset.renderKey === renderKey) return true;

  const ordinal = document.createElement("span");
  ordinal.className = "current-ordinal";
  if (!renderMath(`\\alpha=${latex}`, ordinal)) return false;
  const children = [ordinal];
  if (natural !== null) children.push(naturalNumberNode(natural));
  currentNode.replaceChildren(...children);
  currentNode.dataset.renderKey = renderKey;
  return true;
}

function renderExamples() {
  const examples = currentEncoder.examples ?? [];
  if (examples.length === 0) {
    examplesNode.hidden = true;
    examplesNode.replaceChildren();
    delete examplesNode.dataset.renderKey;
    return;
  }

  const renderKey = `${currentEncoder.name}:${examples.join(";")}`;
  if (examplesNode.dataset.renderKey === renderKey) {
    examplesNode.hidden = false;
    return;
  }
  examplesNode.dataset.renderKey = renderKey;
  examplesNode.hidden = false;
  examplesNode.replaceChildren();

  const label = document.createElement("span");
  label.textContent = "Examples: ";
  examplesNode.append(label);

  for (const [exampleIndex, movesText] of examples.entries()) {
    const link = document.createElement("a");
    link.className = "example-link";
    link.href = `#${currentEncoder.name},${movesText}`;
    link.textContent = `[${exampleIndex + 1}]`;
    examplesNode.append(link);
  }
}

function renderOption(row, index, moves, latex, natural) {
  const href = compactHashAfterMove(moves, index), renderKey = `${index}:${href}:${latex}:${natural ?? ""}`;
  if (row.dataset.renderKey === renderKey) return true;

  const rhs = document.createElement("span");
  rhs.className = "rhs";
  if (!renderMath(latex, rhs)) return false;

  const lhs = document.createElement("a");
  lhs.className = "lhs";
  lhs.href = href;
  lhs.dataset.index = String(index);
  lhs.textContent = `α[${index}]`;

  const children = [lhs, rhs];
  if (natural !== null) children.push(naturalNumberNode(natural));
  row.replaceChildren(...children);
  row.setAttribute(
    "aria-label",
    natural === null ? `alpha ${index}` : `alpha ${index}, natural number ${natural}`,
  );
  row.dataset.renderKey = renderKey;
  return true;
}

function naturalNumberNode(natural) {
  const node = document.createElement("span");
  node.className = "natural-number";
  node.setAttribute("aria-label", `natural number ${natural}`);
  node.textContent = `↦ ${natural.toLocaleString()}`;
  return node;
}

function renderHistory(moves) {
  const previous = renderedHistory;
  renderedHistory = {encoder: currentEncoder, moves, cursor: pathCursor};
  // Each link already contains the whole path, including any future moves.
  if (previous?.encoder === currentEncoder && previous.moves === moves) {
    const start = Math.min(previous.cursor, pathCursor), end = Math.max(previous.cursor, pathCursor);
    const links = historyNode.children;
    for (let prefix = start; prefix <= end; prefix += 1) updateHistoryLink(links[prefix], prefix);
    return;
  }

  const fragment = document.createDocumentFragment(), rootLink = historyLink(0, moves);
  rootLink.setAttribute("aria-label", "root");
  rootLink.textContent = "[*]";
  fragment.append(rootLink);

  let label = "";
  for (const [index, step] of path.entries()) {
    const link = historyLink(index + 1, moves);
    link.textContent = `[${step.index}]`;
    label += `[${step.index}]`;
    link.setAttribute("aria-label", label);
    fragment.append(link);
  }
  historyNode.replaceChildren(fragment);
}

function historyLink(prefix, moves) {
  const link = document.createElement("a");
  link.href = compactHash(currentEncoder, moves, prefix);
  link.dataset.prefix = String(prefix);
  updateHistoryLink(link, prefix);
  return link;
}

function updateHistoryLink(link, prefix) {
  link.classList.toggle("active", prefix === pathCursor);
  link.classList.toggle("future", prefix > pathCursor);
}

function highlightEncoder(encoder) {
  applyPageMetadata(encoderPageTitle(encoder, "Explorer"), encoder.favicon);
  for (const link of nav.querySelectorAll("a[data-encoder]")) {
    link.classList.toggle("active", link.dataset.encoder === encoder.name);
  }
  nav.classList.add("ready");
}

function childrenForEncoder(encoder, ordinal, start = 0, count = buttonCount) {
  const cached = childrenCache.get(ordinal);
  if (cached !== undefined) return count === buttonCount ? cached : cached.slice(start, start + count);

  let result = [];
  try {
    if (encoder.api.isLimit(ordinal)) {
      result = Array.from({length: count}, (_, i) => encoder.api.fsAt(ordinal, start + i));
    } else if (start === 0) {
      const predecessor = encoder.api.predecessor(ordinal);
      if (predecessor !== null) result.push(predecessor);
    }
  } catch {
    return [];
  }

  if (count === buttonCount) {
    childrenCache.set(ordinal, result);
    if (childrenCache.size > childrenCacheLimit) childrenCache.delete(childrenCache.keys().next().value);
  }
  return result;
}

function rootChildrenForEncoder(encoder) {
  if (rootChildrenCache.has(encoder.name)) return rootChildrenCache.get(encoder.name);
  const result = encoder.rootChildren(encoder.api);
  rootChildrenCache.set(encoder.name, result);
  return result;
}

function safeToLatex(ordinal) {
  const cached = currentEncoder.latexCache.get(ordinal);
  if (cached !== undefined) return cached;
  try {
    const result = currentEncoder.api.toLatex(ordinal);
    currentEncoder.latexCache.set(ordinal, result);
    return result;
  } catch {
    return null;
  }
}

function safeNatural(ordinal) {
  const encoder = currentEncoder.numberEncoder;
  try {
    return encoder.natural(ordinal);
  } catch {
    return null;
  }
}

function canVisit(ordinal) {
  if (ordinal == null) return false;
  const cached = previewTermLimitCache.get(ordinal);
  if (cached !== undefined) return cached;

  const seen = new WeakSet(), stack = [ordinal];
  let terms = 0;
  while (stack.length && terms <= previewTermLimit) {
    const item = stack.pop();
    if (seen.has(item)) continue;
    seen.add(item);
    if (Array.isArray(item.terms)) terms += item.terms.length;
    if (Array.isArray(item.entries)) terms += item.entries.length;

    for (const child of Object.values(item)) {
      if (child !== null && typeof child === "object") stack.push(child);
    }
  }

  const allowed = terms <= previewTermLimit;
  previewTermLimitCache.set(ordinal, allowed);
  return allowed;
}

function supportsExtendedFormulaDepth() {
  if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return false;
  if (extendedFormulaDepthSupported !== undefined) return extendedFormulaDepthSupported;

  const probe = document.createElement("div");
  probe.style.cssText = "position: fixed; top: 0; left: 0; visibility: hidden; pointer-events: none; contain: strict;";
  probe.setAttribute("aria-hidden", "true");
  let leaf = probe;
  // Include room for the ancestors of a formula in the page.
  for (let depth = 1; depth < extendedFormulaTreeDepthLimit + 8; depth += 1) {
    const child = document.createElement("div");
    leaf.appendChild(child);
    leaf = child;
  }
  leaf.style.height = "1px";
  document.body.appendChild(probe);
  try {
    extendedFormulaDepthSupported = leaf.offsetHeight === 1;
  } finally {
    probe.remove();
  }
  return extendedFormulaDepthSupported;
}

function fitsFormulaDepth(tree) {
  const stack = [{node: tree, depth: 1}];
  let needsExtendedDepth = false;
  while (stack.length) {
    const {node, depth} = stack.pop();
    if (depth > extendedFormulaTreeDepthLimit) return false;
    if (depth > formulaTreeDepthLimit) needsExtendedDepth = true;
    for (const child of node.children ?? []) stack.push({node: child, depth: depth + 1});
  }
  return !needsExtendedDepth || supportsExtendedFormulaDepth();
}

function renderMath(latex, node) {
  try {
    // Check the layout tree before KaTeX recursively converts it to DOM nodes.
    const tree = window.katex.__renderToDomTree(latex, {
      output: "html", displayMode: true, strict: "ignore", throwOnError: true,
    });
    if (!fitsFormulaDepth(tree)) return false;
    node.replaceChildren(tree.toNode());
    return true;
  } catch {
    return false;
  }
}
