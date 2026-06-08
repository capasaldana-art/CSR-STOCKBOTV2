const STORAGE_KEY = "csr-stockbot-v1";
const CENTRAL_KEY = "csr-stockbot-central-v1";
const BOT_WEBHOOK_URL = "";

const fallbackRefs = [
  { ref: "P800", name: "Poche", type: "consommable", mode: "debit", unit: "poche", entryQty: 50, stock: 32 },
  { ref: "06304", name: "Poche consommable 06304", type: "consommable", mode: "debit", unit: "piece", entryQty: 50, stock: 80 },
  { ref: "UNIVPS200-190", name: "Poches UNIVPS200-190", type: "consommable", mode: "entree", unit: "poches", entryQty: 50, stock: 0 },
  { ref: "CERAMIQUE800", name: "Disques ceramique 800", type: "consommable", mode: "entree", unit: "disques", entryQty: 100, stock: 0 },
  { ref: "120DS691", name: "Peinture 120DS691", type: "produit", mode: "inventaire", unit: "g", entryQty: 0, stock: 0 }
];

let state = { refs: [], log: [] };
let currentScreen = "debit";
let pendingEntry = null;
let pendingInventory = null;
let duplicateRef = null;
let qrScanner = null;
let scanLocked = false;

const els = {
  lastAction: document.querySelector("#lastAction"),
  scanState: document.querySelector("#scanState"),
  debitLog: document.querySelector("#debitLog"),
  manualCode: document.querySelector("#manualCode"),
  manualScan: document.querySelector("#manualScan"),
  entryPending: document.querySelector("#entryPending"),
  entryRef: document.querySelector("#entryRef"),
  entryAmount: document.querySelector("#entryAmount"),
  confirmEntry: document.querySelector("#confirmEntry"),
  inventoryPending: document.querySelector("#inventoryPending"),
  inventoryRef: document.querySelector("#inventoryRef"),
  scalePhoto: document.querySelector("#scalePhoto"),
  weightInput: document.querySelector("#weightInput"),
  confirmWeight: document.querySelector("#confirmWeight"),
  refForm: document.querySelector("#refForm"),
  qrOutput: document.querySelector("#qrOutput"),
  qrCanvas: document.querySelector("#qrCanvas"),
  qrText: document.querySelector("#qrText"),
  duplicatePanel: document.querySelector("#duplicatePanel"),
  duplicateText: document.querySelector("#duplicateText"),
  showExistingQr: document.querySelector("#showExistingQr"),
  editExisting: document.querySelector("#editExisting"),
  cancelDuplicate: document.querySelector("#cancelDuplicate"),
  resetDemo: document.querySelector("#resetDemo")
};

async function loadProducts() {
  try {
    const response = await fetch("products.json");
    if (!response.ok) throw new Error("products.json unavailable");
    return await response.json();
  } catch {
    return fallbackRefs;
  }
}

function loadState(defaultRefs) {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) return JSON.parse(saved);
  return { refs: defaultRefs.map((item) => ({ ...item })), log: [] };
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function loadCentral(defaultRefs) {
  const saved = localStorage.getItem(CENTRAL_KEY);
  if (saved) return JSON.parse(saved);
  const central = { refs: defaultRefs.map((item) => ({ ...item })), events: [] };
  saveCentral(central);
  return central;
}

function saveCentral(central) {
  localStorage.setItem(CENTRAL_KEY, JSON.stringify(central));
}

async function botRequest(action, payload = {}) {
  if (BOT_WEBHOOK_URL) {
    const response = await fetch(BOT_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, payload })
    });
    if (!response.ok) throw new Error("Bot indisponible");
    return response.json();
  }
  return localBot(action, payload);
}

function localBot(action, payload) {
  const central = loadCentral(fallbackRefs);
  const now = new Date().toISOString();
  const pushEvent = (type, data) => {
    central.events.unshift({ type, ...data, at: now, user: "terrain" });
    central.events = central.events.slice(0, 80);
  };

  if (action === "getReference") {
    return { ok: true, item: central.refs.find((item) => item.ref.toUpperCase() === payload.ref.toUpperCase()) || null };
  }

  if (action === "createReference") {
    const exists = central.refs.find((item) => item.ref.toUpperCase() === payload.item.ref.toUpperCase());
    if (exists) return { ok: true, exists: true, item: exists, qr: `CSR:${exists.ref}` };
    central.refs.push({ ...payload.item, stock: 0 });
    pushEvent("reference_created", { ref: payload.item.ref });
    pushEvent("qr_generated", { ref: payload.item.ref, qr: `CSR:${payload.item.ref}` });
    saveCentral(central);
    return { ok: true, exists: false, item: payload.item, qr: `CSR:${payload.item.ref}` };
  }

  if (action === "event") {
    const ref = payload.ref;
    const item = central.refs.find((entry) => entry.ref.toUpperCase() === ref.toUpperCase());
    if (item && payload.type === "debit") item.stock = Number(item.stock || 0) - 1;
    if (item && payload.type === "entree") item.stock = Number(item.stock || 0) + Number(payload.quantity || 0);
    if (item && payload.type === "inventaire") item.stock = Number(payload.weight || 0);
    pushEvent(payload.type, payload);
    saveCentral(central);
    return { ok: true, item };
  }

  return { ok: false };
}

function normalizeCode(value) {
  return value.trim().toUpperCase().replace(/^CSR:/, "");
}

async function findRef(code) {
  const ref = normalizeCode(code);
  const result = await botRequest("getReference", { ref });
  return result.item;
}

function setLast(text, tone = "scan") {
  els.lastAction.textContent = text;
  els.scanState.textContent = tone;
}

function modeOf(item) {
  return String(item.mode || "").toLowerCase();
}

function logAction(text, detail = "") {
  state.log.unshift({ text, detail, at: new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) });
  state.log = state.log.slice(0, 6);
  saveState();
  renderLog();
}

function renderLog() {
  els.debitLog.innerHTML = state.log.map((row) => `
    <div class="log-row">
      <span><strong>${row.text}</strong> ${row.detail}</span>
      <span>${row.at}</span>
    </div>
  `).join("");
}

function switchScreen(screen) {
  currentScreen = screen;
  document.querySelectorAll(".screen").forEach((node) => node.classList.toggle("active", node.dataset.screen === screen));
  document.querySelectorAll(".bottom-nav button").forEach((node) => node.classList.toggle("active", node.dataset.target === screen));
  setLast(screen === "debit" ? "Pret debit" : "Pret scan");
}

async function handleScan(rawCode) {
  if (scanLocked) return;
  scanLocked = true;
  setTimeout(() => { scanLocked = false; }, 900);

  const item = await findRef(rawCode);
  if (!item) {
    setLast("Inconnu", "QR");
    return;
  }

  if (currentScreen === "debit") {
    if (modeOf(item) !== "debit") {
      setLast(`${item.ref} inventaire`, "Mode");
      return;
    }
    await botRequest("event", { type: "debit", ref: item.ref, quantity: -1, date: new Date().toISOString(), user: "terrain" });
    setLast(`${item.ref} -1`, "OK");
    logAction(`${item.ref} -1`, item.name);
    return;
  }

  if (currentScreen === "entree") {
    if (modeOf(item) === "inventaire") {
      setLast(`${item.ref} inventaire`, "Mode");
      return;
    }
    pendingEntry = item;
    els.entryPending.classList.remove("hidden");
    els.entryRef.textContent = `${item.ref} - ${item.name}`;
    els.entryAmount.textContent = `+${item.entryQty} ${item.unit}`;
    setLast(`${item.ref} +${item.entryQty}`, "Entree");
    return;
  }

  if (currentScreen === "inventaire") {
    if (modeOf(item) !== "inventaire") {
      setLast(`${item.ref} debit`, "Mode");
      return;
    }
    pendingInventory = item;
    els.inventoryPending.classList.remove("hidden");
    els.inventoryRef.textContent = `${item.ref} - ${item.name}`;
    els.weightInput.value = "";
    setLast(`${item.ref} balance`, "Photo");
  }
}

async function startScanner() {
  if (!window.Html5Qrcode) {
    setLast("Scan manuel", "Local");
    return;
  }
  try {
    qrScanner = new Html5Qrcode("qrReader");
    await qrScanner.start(
      { facingMode: "environment" },
      { fps: 10, qrbox: { width: 220, height: 220 } },
      (decodedText) => handleScan(decodedText)
    );
    setLast("Pret scan");
  } catch {
    setLast("Scan manuel", "Camera");
  }
}

async function readWeightFromPhoto(file) {
  if (!file || !window.Tesseract) return "";
  setLast("OCR...", "Photo");
  const result = await Tesseract.recognize(file, "eng");
  const text = result.data.text.replace(",", ".");
  const match = text.match(/\d+(?:\.\d+)?/);
  return match ? match[0] : "";
}

function drawQr(canvas, text) {
  const matrix = makeQrMatrix(text);
  const modules = matrix.length;
  const size = 240;
  const margin = 4;
  const cell = size / (modules + margin * 2);
  const context = canvas.getContext("2d");
  canvas.width = size;
  canvas.height = size;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, size, size);
  context.fillStyle = "#111";
  for (let row = 0; row < modules; row += 1) {
    for (let col = 0; col < modules; col += 1) {
      if (matrix[row][col]) {
        context.fillRect((col + margin) * cell, (row + margin) * cell, Math.ceil(cell), Math.ceil(cell));
      }
    }
  }
}

function makeQrMatrix(text) {
  const version = 2;
  const size = 17 + version * 4;
  const dataCodewords = 34;
  const eccCodewords = 10;
  const bytes = [...text].map((char) => char.charCodeAt(0));
  const bits = [0, 1, 0, 0];
  appendBits(bits, bytes.length, 8);
  bytes.forEach((byte) => appendBits(bits, byte, 8));
  const capacityBits = dataCodewords * 8;
  appendBits(bits, 0, Math.min(4, capacityBits - bits.length));
  while (bits.length % 8) bits.push(0);

  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  }
  for (let pad = 0; data.length < dataCodewords; pad += 1) {
    data.push(pad % 2 ? 0x11 : 0xec);
  }

  const codewords = data.concat(reedSolomon(data, eccCodewords));
  const matrix = Array.from({ length: size }, () => Array(size).fill(false));
  const reserved = Array.from({ length: size }, () => Array(size).fill(false));

  placeFinder(matrix, reserved, 0, 0);
  placeFinder(matrix, reserved, size - 7, 0);
  placeFinder(matrix, reserved, 0, size - 7);
  placeAlignment(matrix, reserved, 18, 18);
  placeTiming(matrix, reserved);
  reserveFormat(reserved);
  matrix[4 * version + 9][8] = true;
  reserved[4 * version + 9][8] = true;

  const dataBits = codewords.flatMap((byte) => {
    const out = [];
    appendBits(out, byte, 8);
    return out;
  });
  let bitIndex = 0;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let offset = 0; offset < 2; offset += 1) {
        const x = col - offset;
        if (reserved[row][x]) continue;
        const dark = dataBits[bitIndex] === 1;
        matrix[row][x] = dark !== ((row + x) % 2 === 0);
        bitIndex += 1;
      }
    }
    upward = !upward;
  }

  placeFormat(matrix, reserved, 0);
  return matrix;
}

function appendBits(target, value, length) {
  for (let i = length - 1; i >= 0; i -= 1) {
    target.push((value >>> i) & 1);
  }
}

function setModule(matrix, reserved, row, col, dark) {
  if (row < 0 || col < 0 || row >= matrix.length || col >= matrix.length) return;
  matrix[row][col] = dark;
  reserved[row][col] = true;
}

function placeFinder(matrix, reserved, x, y) {
  for (let row = -1; row <= 7; row += 1) {
    for (let col = -1; col <= 7; col += 1) {
      const yy = y + row;
      const xx = x + col;
      const dark = row >= 0 && row <= 6 && col >= 0 && col <= 6 && (row === 0 || row === 6 || col === 0 || col === 6 || (row >= 2 && row <= 4 && col >= 2 && col <= 4));
      setModule(matrix, reserved, yy, xx, dark);
    }
  }
}

function placeAlignment(matrix, reserved, centerX, centerY) {
  for (let row = -2; row <= 2; row += 1) {
    for (let col = -2; col <= 2; col += 1) {
      const dark = Math.max(Math.abs(row), Math.abs(col)) !== 1;
      setModule(matrix, reserved, centerY + row, centerX + col, dark);
    }
  }
}

function placeTiming(matrix, reserved) {
  for (let i = 8; i < matrix.length - 8; i += 1) {
    setModule(matrix, reserved, 6, i, i % 2 === 0);
    setModule(matrix, reserved, i, 6, i % 2 === 0);
  }
}

function reserveFormat(reserved) {
  const size = reserved.length;
  for (let i = 0; i < 9; i += 1) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8][size - 1 - i] = true;
    reserved[size - 1 - i][8] = true;
  }
}

function placeFormat(matrix, reserved, mask) {
  const size = matrix.length;
  const format = formatBits(1, mask);
  for (let i = 0; i <= 5; i += 1) setModule(matrix, reserved, 8, i, ((format >>> i) & 1) === 1);
  setModule(matrix, reserved, 8, 7, ((format >>> 6) & 1) === 1);
  setModule(matrix, reserved, 8, 8, ((format >>> 7) & 1) === 1);
  setModule(matrix, reserved, 7, 8, ((format >>> 8) & 1) === 1);
  for (let i = 9; i < 15; i += 1) setModule(matrix, reserved, 14 - i, 8, ((format >>> i) & 1) === 1);
  for (let i = 0; i < 8; i += 1) setModule(matrix, reserved, size - 1 - i, 8, ((format >>> i) & 1) === 1);
  for (let i = 8; i < 15; i += 1) setModule(matrix, reserved, 8, size - 15 + i, ((format >>> i) & 1) === 1);
}

function formatBits(level, mask) {
  let data = (level << 3) | mask;
  let value = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if (((value >>> i) & 1) === 1) value ^= 0x537 << (i - 10);
  }
  return (((data << 10) | value) ^ 0x5412) & 0x7fff;
}

function reedSolomon(data, degree) {
  const gen = rsGenerator(degree);
  const result = Array(degree).fill(0);
  data.forEach((byte) => {
    const factor = byte ^ result.shift();
    result.push(0);
    gen.slice(1).forEach((coefficient, index) => {
      result[index] ^= gfMultiply(coefficient, factor);
    });
  });
  return result;
}

function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = Array(poly.length + 1).fill(0);
    poly.forEach((coefficient, index) => {
      next[index] ^= coefficient;
      next[index + 1] ^= gfMultiply(coefficient, gfPow(i));
    });
    poly = next;
  }
  return poly;
}

function gfPow(power) {
  let value = 1;
  for (let i = 0; i < power; i += 1) value = gfMultiply(value, 2);
  return value;
}

function gfMultiply(left, right) {
  let result = 0;
  for (; right > 0; right >>>= 1) {
    if (right & 1) result ^= left;
    left <<= 1;
    if (left & 0x100) left ^= 0x11d;
  }
  return result;
}

document.querySelectorAll(".bottom-nav button").forEach((button) => {
  button.addEventListener("click", () => switchScreen(button.dataset.target));
});

els.manualScan.addEventListener("click", () => {
  handleScan(els.manualCode.value);
  els.manualCode.value = "";
  els.manualCode.focus();
});

els.manualCode.addEventListener("keydown", (event) => {
  if (event.key === "Enter") els.manualScan.click();
});

els.confirmEntry.addEventListener("click", () => {
  if (!pendingEntry) return;
  botRequest("event", {
    type: "entree",
    ref: pendingEntry.ref,
    quantity: Number(pendingEntry.entryQty || 0),
    unit: pendingEntry.unit,
    date: new Date().toISOString(),
    user: "terrain"
  });
  setLast(`${pendingEntry.ref} +${pendingEntry.entryQty}`, "OK");
  logAction(`${pendingEntry.ref} +${pendingEntry.entryQty}`, pendingEntry.name);
  pendingEntry = null;
  els.entryPending.classList.add("hidden");
});

els.scalePhoto.addEventListener("change", async (event) => {
  const weight = await readWeightFromPhoto(event.target.files[0]);
  els.weightInput.value = weight;
  setLast(weight ? `${weight} kg ?` : "Poids ?", "OCR");
});

els.confirmWeight.addEventListener("click", () => {
  if (!pendingInventory) return;
  const weight = Number(els.weightInput.value);
  if (!Number.isFinite(weight) || weight < 0) {
    setLast("Poids ?", "Erreur");
    return;
  }
  botRequest("event", {
    type: "inventaire",
    ref: pendingInventory.ref,
    weight,
    unit: pendingInventory.unit,
    date: new Date().toISOString(),
    user: "terrain"
  });
  setLast(`${pendingInventory.ref} ${weight}${pendingInventory.unit}`, "OK");
  logAction(`${pendingInventory.ref}`, `${weight} ${pendingInventory.unit}`);
  pendingInventory = null;
  els.inventoryPending.classList.add("hidden");
});

els.refForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(els.refForm);
  const ref = normalizeCode(data.get("ref"));
  const existing = await botRequest("getReference", { ref });
  if (existing.item) {
    duplicateRef = existing.item;
    els.duplicatePanel.classList.remove("hidden");
    els.duplicateText.textContent = `${existing.item.ref} - ${existing.item.name}`;
    setLast("Reference deja existante", "Bot");
    return;
  }

  const item = {
    ref,
    name: data.get("name").trim(),
    type: data.get("type"),
    mode: data.get("mode"),
    unit: data.get("unit").trim(),
    entryQty: Number(data.get("entryQty")),
    stock: 0
  };

  const created = await botRequest("createReference", { item });
  const qrText = created.qr || `CSR:${ref}`;
  els.qrOutput.classList.remove("hidden");
  els.qrText.textContent = qrText;
  drawQr(els.qrCanvas, qrText);
  setLast(`${ref} cree`, "QR");
});

els.showExistingQr.addEventListener("click", () => {
  if (!duplicateRef) return;
  const qrText = `CSR:${duplicateRef.ref}`;
  els.qrOutput.classList.remove("hidden");
  els.qrText.textContent = qrText;
  drawQr(els.qrCanvas, qrText);
  setLast(`${duplicateRef.ref} QR`, "OK");
});

els.editExisting.addEventListener("click", () => {
  if (!duplicateRef) return;
  els.refForm.elements.ref.value = duplicateRef.ref;
  els.refForm.elements.name.value = duplicateRef.name;
  els.refForm.elements.mode.value = duplicateRef.mode;
  els.refForm.elements.unit.value = duplicateRef.unit;
  els.refForm.elements.entryQty.value = duplicateRef.entryQty || 0;
  els.duplicatePanel.classList.add("hidden");
  botRequest("event", { type: "correction", ref: duplicateRef.ref, date: new Date().toISOString(), user: "terrain" });
  setLast("Modification", "Bot");
});

els.cancelDuplicate.addEventListener("click", () => {
  duplicateRef = null;
  els.duplicatePanel.classList.add("hidden");
  setLast("Annule", "Bot");
});

els.resetDemo.addEventListener("click", () => {
  state = { refs: fallbackRefs.map((item) => ({ ...item })), log: [] };
  saveCentral({ refs: fallbackRefs.map((item) => ({ ...item })), events: [] });
  saveState();
  renderLog();
  setLast("Bot local recharge", "OK");
});

async function init() {
  const products = await loadProducts();
  loadCentral(products);
  state = loadState(products);
  renderLog();
  switchScreen("debit");
  startScanner();
}

init();
