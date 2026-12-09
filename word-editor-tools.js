// Word-like editing tools for EstiloAPA. The document is the source of truth.
// Never normalize APA 7 styles after import or mutate #preview for search.
(function () {
  "use strict";
  const HISTORY_LIMIT = 36;
  const HISTORY_BYTES = 8 * 1024 * 1024;
  const TYPING_WINDOW = 700;
  const WORD_CHAR = /[\p{L}\p{N}_]/u;
  const root = () => document.getElementById("preview");
  const shell = () => document.getElementById("apaEditorShell");
  let entries = [];
  let index = -1;
  let restoring = false;
  let typingAt = 0;
  let typingType = "";
  let lastRange = null;
  let searchPanel = null;
  let searchInput = null;
  let replaceInput = null;
  let matchLabel = null;
  let caseCheckbox = null;
  let wholeCheckbox = null;
  let currentMatch = 0;

  function inside(node) {
    const el = root();
    return !!el && !!node && (node === el || el.contains(node));
  }
  function getRange() {
    const selected = window.getSelection?.();
    if (selected?.rangeCount && inside(selected.getRangeAt(0).commonAncestorContainer)) {
      return selected.getRangeAt(0);
    }
    if (lastRange && inside(lastRange.commonAncestorContainer)) return lastRange;
    return null;
  }
  function rememberSelection() {
    const selected = window.getSelection?.();
    if (selected?.rangeCount && inside(selected.getRangeAt(0).commonAncestorContainer)) {
      lastRange = selected.getRangeAt(0).cloneRange();
    }
  }
  function setSelection(range) {
    const selected = window.getSelection?.();
    if (!range || !selected) return;
    root().focus?.({ preventScroll: true });
    selected.removeAllRanges();
    selected.addRange(range);
    rememberSelection();
  }
  function nodePath(node) {
    const el = root(), path = [];
    while (node && node !== el) {
      const parent = node.parentNode;
      if (!parent) return null;
      const at = Array.prototype.indexOf.call(parent.childNodes, node);
      if (at < 0) return null;
      path.unshift(at);
      node = parent;
    }
    return node === el ? path : null;
  }
  function locatePath(path) {
    if (!Array.isArray(path)) return null;
    let node = root();
    for (const at of path) node = node?.childNodes?.[at];
    return node || null;
  }
  function captureSelection() {
    const range = getRange();
    if (!range) return null;
    const start = nodePath(range.startContainer), end = nodePath(range.endContainer);
    if (!start || !end) return null;
    return { start, startOffset: range.startOffset, end, endOffset: range.endOffset };
  }
  function restoreSelection(where) {
    if (!where) { root()?.focus?.(); return; }
    const a = locatePath(where.start), b = locatePath(where.end);
    if (!a || !b) { root()?.focus?.(); return; }
    const limit = node => node.nodeType === 3 ? node.data.length : node.childNodes.length;
    try {
      const range = document.createRange();
      range.setStart(a, Math.min(where.startOffset, limit(a)));
      range.setEnd(b, Math.min(where.endOffset, limit(b)));
      setSelection(range);
    } catch { root()?.focus?.(); }
  }
  function documentSettings() {
    return {header:root().dataset.wordHeader || "", footer:root().dataset.wordFooter || "", lang:root().lang || "es-PR"};
  }
  function restoreDocumentSettings(settings = {}) {
    for (const [key, prop] of [["header","wordHeader"],["footer","wordFooter"]]) {
      root().dataset[prop] = String(settings[key] || "");
      const field = document.getElementById("wordRunning" + key);
      if (field) field.value = root().dataset[prop];
    }
    root().lang = settings.lang === "en-US" ? "en-US" : "es-PR";
    const language = document.querySelector("#wordLiveStatus select");
    if (language) language.value = root().lang;
  }
  function snapshot() {
    const el = root();
    return el ? { html: el.innerHTML, settings: documentSettings(), selection: captureSelection() } : null;
  }
  function stateEquals(a, b) { return !!a && !!b && a.html === b.html && JSON.stringify(a.settings) === JSON.stringify(b.settings); }
  function ensureHistory() {
    if (index >= 0) return;
    const state = snapshot();
    if (state) { entries = [state]; index = 0; }
  }
  function limitHistory() {
    let bytes = entries.reduce((sum, item) => sum + item.html.length * 2, 0);
    while (entries.length > 2 && (entries.length > HISTORY_LIMIT || bytes > HISTORY_BYTES)) {
      const removed = entries.shift();
      bytes -= removed.html.length * 2;
      index--;
    }
  }
  function commit(inputType = "") {
    if (restoring) return;
    ensureHistory();
    const next = snapshot();
    if (!next || index < 0) return;
    const current = entries[index];
    if (stateEquals(current, next)) { current.selection = next.selection; return; }
    entries.splice(index + 1);
    const now = Date.now();
    const typing = inputType === "insertText" || inputType === "deleteContentBackward" ||
      inputType === "deleteContentForward";
    if (typing && typingType === inputType && now - typingAt < TYPING_WINDOW &&
        index > 0 && index === entries.length - 1) {
      entries[index] = next; // One Undo for a short uninterrupted typing burst.
    } else {
      entries.push(next);
      index = entries.length - 1;
    }
    typingAt = typing ? now : 0;
    typingType = typing ? inputType : "";
    limitHistory();
  }
  function synchronizeHistory() {
    ensureHistory();
    const state = snapshot();
    if (state && index >= 0 && !stateEquals(entries[index], state)) commit();
  }
  function restore(state) {
    if (!state || !root()) return;
    restoring = true;
    try {
      window.apaResetProtectedDocument?.();
      root().innerHTML = state.html;
      restoreDocumentSettings(state.settings);
      lastRange = null;
      restoreSelection(state.selection);
      root().dispatchEvent(new Event("input", { bubbles: true }));
    } finally { restoring = false; typingAt = 0; typingType = ""; }
  }
  function undo() {
    synchronizeHistory();
    if (index <= 0) return false;
    restore(entries[--index]);
    return true;
  }
  function redo() {
    synchronizeHistory();
    if (index < 0 || index >= entries.length - 1) return false;
    restore(entries[++index]);
    return true;
  }
  function resetHistory() {
    entries = [];
    index = -1;
    typingAt = 0;
    typingType = "";
    lastRange = null;
    ensureHistory();
  }
  function changed() {
    const el = root();
    el?.dispatchEvent(new Event("input", { bubbles: true }));
    rememberSelection();
  }
  function report(message, error = false) {
    const status = document.getElementById("status");
    if (status) {
      status.textContent = message;
      status.className = error ? "status error" : "status success";
    }
  }
  function makeButton(label, callback, title) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "word-ribbon-action";
    button.textContent = label;
    if (title) button.title = title;
    button.addEventListener("mousedown", event => event.preventDefault());
    button.addEventListener("click", callback);
    return button;
  }
  function makeGroup(label) {
    const group = document.createElement("div");
    group.className = "word-ribbon-group";
    const caption = document.createElement("span");
    caption.className = "word-ribbon-group-label";
    caption.textContent = label;
    group.append(caption);
    return group;
  }
  function command(name, value) {
    const range = getRange();
    if (!range) { report("Place the cursor in the document first.", true); return false; }
    setSelection(range);
    const success = document.execCommand(name, false, value ?? null);
    if (success) changed();
    else report("This formatting command is not available in your browser.", true);
    return success;
  }
  function selectDocument() {
    const range = document.createRange();
    range.selectNodeContents(root());
    setSelection(range);
  }
  function applySpanStyle(property, value) {
    const range = getRange();
    if (!range || range.collapsed) {
      report("Select text in a paragraph to apply this formatting.", true);
      return false;
    }
    const block = node => {
      const el = node.nodeType === 1 ? node : node.parentElement;
      return el?.closest?.("p,h1,h2,h3,h4,h5,h6,li,td,th");
    };
    if (!block(range.startContainer) || block(range.startContainer) !== block(range.endContainer)) {
      report("Select text within one paragraph or table cell.", true);
      return false;
    }
    const span = document.createElement("span");
    span.style.setProperty(property, value);
    try {
      span.append(range.extractContents());
      range.insertNode(span);
      const selected = document.createRange();
      selected.selectNodeContents(span);
      setSelection(selected);
      changed();
      return true;
    } catch {
      report("The selected text could not be formatted.", true);
      return false;
    }
  }

  function currentTableCell() {
    const range = getRange();
    if (!range) return null;
    const node = range.startContainer.nodeType === 1 ?
      range.startContainer : range.startContainer.parentElement;
    const cell = node?.closest?.("td,th");
    return cell && inside(cell) ? cell : null;
  }
  function tableContext() {
    const cell = currentTableCell();
    const table = cell?.closest?.("table");
    if (!table) { report("Place the cursor inside a table first.", true); return null; }
    // Merged tables require structure-aware operations not provided by this tool.
    if ([...table.querySelectorAll("td,th")].some(item =>
      Number(item.getAttribute("rowspan") || 1) > 1 ||
      Number(item.getAttribute("colspan") || 1) > 1)) {
      report("Complex merged tables must be edited in Word after export.", true);
      return null;
    }
    return { cell, table, row: cell.closest("tr"), column: cell.cellIndex };
  }
  function editTable(action) {
    const context = tableContext();
    if (!context) return false;
    const { table, row, column } = context;
    if (["deleteRow", "deleteColumn"].includes(action) && !window.confirm("¿Eliminar la fila o columna seleccionada y su contenido?")) return false;
    synchronizeHistory();
    if (action === "addRow") {
      const inserted = document.createElement("tr");
      for (const existing of [...row.cells]) {
        const cell = document.createElement("td");
        cell.textContent = "";
        inserted.append(cell);
      }
      row.after(inserted);
    } else if (action === "addColumn") {
      for (const targetRow of [...table.rows]) {
        const added = document.createElement("td");
        added.textContent = "";
        const target = targetRow.cells[column];
        if (target) target.after(added);
        else targetRow.append(added);
      }
    } else if (action === "deleteRow") {
      if (table.rows.length <= 1) return false;
      row.remove();
    } else if (action === "deleteColumn") {
      if (table.rows[0]?.cells.length <= 1) return false;
      for (const targetRow of [...table.rows]) targetRow.cells[column]?.remove();
    } else return false;
    changed();
    return true;
  }
  function openOutline() {
    const headings = [...root().querySelectorAll(
      "h1,h2,h3,h4,h5,h6,[data-apa-heading-level],.apa-editor-title"
    )];
    const list = document.createElement("section");
    list.className = "word-outline";
    list.setAttribute("aria-label", "Document Outline");
    const title = document.createElement("strong");
    title.textContent = "Document Outline";
    const close = makeButton("Close", () => list.remove());
    const head = document.createElement("div");
    head.className = "word-outline-header";
    head.append(title, close);
    list.append(head);
    if (!headings.length) {
      const empty = document.createElement("p");
      empty.textContent = "No document headings found.";
      list.append(empty);
    } else {
      for (const heading of headings.slice(0, 250)) {
        const jump = makeButton((heading.textContent || "Untitled heading").trim().slice(0, 90), () => {
          heading.scrollIntoView?.({ behavior: "smooth", block: "center" });
          list.remove();
        });
        jump.className = "word-outline-link";
        list.append(jump);
      }
    }
    document.getElementById("wordDocumentOutline")?.remove();
    list.id = "wordDocumentOutline";
    shell().parentNode.insertBefore(list, shell());
  }

  function textMap() {
    const el = root();
    if (!el) return { text: "", spans: [] };
    const spans = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node, text = "", previousBlock = null;
    while ((node = walker.nextNode())) {
      if (!node.data) continue;
      let parent = node.parentElement, excluded = false;
      while (parent && parent !== el) {
        if (parent.getAttribute?.("contenteditable") === "false" ||
            ["SCRIPT", "STYLE"].includes(parent.tagName)) { excluded = true; break; }
        parent = parent.parentElement;
      }
      if (excluded) continue;
      const block = node.parentElement.closest("p,h1,h2,h3,h4,h5,h6,li,td,th,blockquote,div") || el;
      if (previousBlock && previousBlock !== block) text += "\n";
      previousBlock = block;
      spans.push({ node, start: text.length, end: text.length + node.data.length });
      text += node.data;
    }
    return { text, spans };
  }
  function searchMatches() {
    const query = searchInput?.value || "";
    if (!query) return [];
    const text = textMap().text;
    const source = caseCheckbox?.checked ? text : text.toLocaleLowerCase();
    const needle = caseCheckbox?.checked ? query : query.toLocaleLowerCase();
    const matches = [];
    let from = 0;
    while (from <= source.length - needle.length && matches.length < 5000) {
      const at = source.indexOf(needle, from);
      if (at < 0) break;
      const before = at > 0 ? text[at - 1] : "";
      const after = at + needle.length < text.length ? text[at + needle.length] : "";
      const allowed = !wholeCheckbox?.checked || (!WORD_CHAR.test(before) && !WORD_CHAR.test(after));
      if (allowed) matches.push({ start: at, end: at + needle.length });
      from = at + Math.max(1, needle.length);
    }
    return matches;
  }
  function rangeAtOffsets(start, end) {
    const spans = textMap().spans;
    const a = spans.find(part => part.start <= start && start < part.end) ||
      spans.find(part => part.start === start);
    const b = spans.find(part => part.start < end && end <= part.end) ||
      spans.find(part => part.end === end);
    if (!a || !b) return null;
    const range = document.createRange();
    range.setStart(a.node, start - a.start);
    range.setEnd(b.node, end - b.start);
    return range;
  }
  function updateMatches(select = false) {
    const matches = searchMatches();
    if (matches.length) currentMatch = Math.max(0, Math.min(currentMatch, matches.length - 1));
    else currentMatch = 0;
    if (matchLabel) matchLabel.textContent = matches.length ?
      String(currentMatch + 1) + " of " + matches.length + " matches" : "No matches";
    if (select && matches.length) {
      const found = matches[currentMatch];
      const range = rangeAtOffsets(found.start, found.end);
      if (range) {
        setSelection(range);
        const node = range.startContainer.nodeType === 3 ?
          range.startContainer.parentElement : range.startContainer;
        node?.scrollIntoView?.({ block: "center", inline: "nearest" });
      }
    }
    return matches;
  }
  function navigate(direction) {
    const matches = searchMatches();
    if (!matches.length) { updateMatches(); return; }
    currentMatch = (currentMatch + direction + matches.length) % matches.length;
    updateMatches(true);
  }
  function replaceRange(match, withText) {
    const range = rangeAtOffsets(match.start, match.end);
    if (!range) return false;
    range.deleteContents();
    const text = document.createTextNode(withText);
    range.insertNode(text);
    range.setStartAfter(text);
    range.collapse(true);
    setSelection(range);
    return true;
  }
  function replaceOne() {
    const matches = searchMatches();
    if (!matches.length) { updateMatches(); return; }
    const chosen = matches[Math.min(currentMatch, matches.length - 1)];
    if (!replaceRange(chosen, replaceInput.value)) return;
    changed();
    updateMatches(true);
  }
  function replaceAll() {
    const original = searchMatches();
    if (!original.length) { updateMatches(); return; }
    let changedCount = 0;
    // Recompute node locations after each replacement. Work backward so the
    // original positions of earlier matches remain stable without rewriting HTML.
    for (let i = original.length - 1; i >= 0; i--) {
      const current = searchMatches();
      const match = current.find(part => part.start === original[i].start);
      if (match && replaceRange(match, replaceInput.value)) changedCount++;
    }
    if (changedCount) changed();
    currentMatch = 0;
    updateMatches();
    report("Replaced " + changedCount + " occurrence(s).");
  }
  function openSearch(showReplace = false) {
    if (!searchPanel) return;
    document.body.classList.remove("word-focus-mode");
    document.getElementById("wordFocusMode")?.setAttribute("aria-pressed", "false");
    searchPanel.hidden = false;
    searchPanel.classList.toggle("word-find-replace-mode", showReplace);
    searchPanel.setAttribute("aria-label", showReplace ? "Find and Replace" : "Find");
    searchInput.focus();
    searchInput.select();
    updateMatches();
  }
  function closeSearch() {
    if (!searchPanel) return;
    searchPanel.hidden = true;
    root()?.focus?.();
  }
  function makeSearchPanel() {
    const container = document.createElement("section");
    container.id = "wordFindPanel";
    container.className = "word-find-panel";
    container.hidden = true;
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", "Find and Replace");

    const header = document.createElement("div");
    header.className = "word-find-header";
    const label = document.createElement("strong");
    label.textContent = "Find and Replace";
    header.append(label, makeButton("Close", closeSearch));
    const row = document.createElement("div");
    row.className = "word-find-row";
    searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.placeholder = "Find in document";
    searchInput.setAttribute("aria-label", "Find text");
    searchInput.addEventListener("input", () => { currentMatch = 0; updateMatches(true); });
    row.append(searchInput, makeButton("Previous", () => navigate(-1)),
      makeButton("Next", () => navigate(1)));
    matchLabel = document.createElement("span");
    matchLabel.className = "word-find-count";
    matchLabel.setAttribute("role", "status");
    matchLabel.textContent = "No matches";
    row.append(matchLabel);
    const replacement = document.createElement("div");
    replacement.className = "word-find-row word-replace-row";
    replaceInput = document.createElement("input");
    replaceInput.type = "text";
    replaceInput.placeholder = "Replace with";
    replaceInput.setAttribute("aria-label", "Replacement text");
    replacement.append(replaceInput, makeButton("Replace", replaceOne),
      makeButton("Replace All", replaceAll));
    const flags = document.createElement("div");
    flags.className = "word-find-flags";
    const flag = (text, description) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      label.append(input, document.createTextNode(" " + text));
      input.setAttribute("aria-label", description);
      input.addEventListener("change", () => { currentMatch = 0; updateMatches(true); });
      flags.append(label);
      return input;
    };
    caseCheckbox = flag("Match case", "Search is case sensitive");
    wholeCheckbox = flag("Whole words", "Match whole words only");
    container.append(header, row, replacement, flags);
    searchPanel = container;
    shell().parentNode.insertBefore(container, shell());
  }
  function installDocumentStatus() {
    const editor = root();
    if (!editor || document.getElementById("wordLiveStatus")) return;
    const bar = document.createElement("div");
    bar.id = "wordLiveStatus";
    bar.setAttribute("role", "status");
    bar.style.cssText = "display:flex;flex-wrap:wrap;gap:12px;align-items:center;padding:8px 12px;border-top:1px solid #cbd5e1;font-size:12px";
    const counts = document.createElement("span");
    const language = document.createElement("select");
    language.setAttribute("aria-label", "Idioma de revisión ortográfica");
    for (const [value, label] of [["es-PR","Español (Puerto Rico)"],["en-US","English (US)"]]) {
      language.add(new Option(label, value));
    }
    language.value = editor.lang === "en-US" ? "en-US" : "es-PR";
    editor.lang = language.value;
    language.addEventListener("change", () => { editor.lang = language.value; changed(); });
    const update = () => {
      const text = editor.innerText || "";
      const words = text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || [];
      counts.textContent = words.length.toLocaleString() + " palabras · " +
        text.length.toLocaleString() + " caracteres · " +
        editor.querySelectorAll("img").length + " imágenes";
    };
    let pending = false;
    const schedule = () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => { pending = false; update(); });
    };
    bar.append(counts, language);
    const paper = editor.closest(".paper-wrap") || editor;
    paper.after(bar);
    editor.addEventListener("input", schedule);
    editor.addEventListener("apa-document-loaded", schedule);
    new MutationObserver(schedule).observe(editor, { childList:true, subtree:true, characterData:true });
    update();
  }
  function installLocalRecovery() {
    const editor = root();
    const panel = document.getElementById("word-ribbon-panel-archivo");
    if (!editor || !panel || document.getElementById("wordLocalRecovery")) return;
    const key = "estiloapa-local-draft-v1";
    const group = makeGroup("Recuperación local");
    group.id = "wordLocalRecovery";
    const label = document.createElement("label");
    const enabled = document.createElement("input");
    enabled.type = "checkbox";
    label.append(enabled, document.createTextNode(" Guardado automático local"));
    const state = document.createElement("span");
    state.setAttribute("role", "status");
    state.style.fontSize = "12px";
    let timer;
    function save() {
      if (!enabled.checked || !editor.textContent.trim() && !editor.querySelector("img,table")) return;
      try {
        localStorage.setItem(key, JSON.stringify({html:editor.innerHTML, settings:documentSettings(), savedAt:new Date().toISOString()}));
        state.textContent = "Copia local guardada";
      } catch {
        state.textContent = "No se pudo guardar: espacio local insuficiente o bloqueado.";
      }
    }
    enabled.addEventListener("change", () => {
      if (enabled.checked) save();
      else { clearTimeout(timer); state.textContent = "Guardado automático desactivado"; }
    });
    editor.addEventListener("input", () => {
      clearTimeout(timer);
      if (enabled.checked) timer = setTimeout(save, 1200);
    });
    const restore = makeButton("Recuperar copia", () => {
      try {
        const draft = JSON.parse(localStorage.getItem(key) || "null");
        if (!draft || typeof draft.html !== "string") { state.textContent = "No hay copia guardada."; return; }
        if (!window.confirm("¿Reemplazar el contenido actual por la copia local del " + new Date(draft.savedAt).toLocaleString() + "?")) return;
        synchronizeHistory();
        window.apaResetProtectedDocument?.();
        editor.innerHTML = draft.html;
        restoreDocumentSettings(draft.settings);
        lastRange = null;
        changed();
        state.textContent = "Copia recuperada";
      } catch { state.textContent = "No se pudo recuperar la copia."; }
    });
    const remove = makeButton("Eliminar copia", () => {
      if (!window.confirm("¿Eliminar la copia local guardada?")) return;
      try { clearTimeout(timer); enabled.checked = false; localStorage.removeItem(key); state.textContent = "Copia eliminada"; }
      catch { state.textContent = "No se pudo eliminar la copia."; }
    });
    const versions = document.createElement("select");
    versions.setAttribute("aria-label", "Versiones locales guardadas");
    function database() {
      return new Promise((resolve, reject) => {
        const request = indexedDB.open("EstiloAPAStudio", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("versions", {keyPath:"id", autoIncrement:true});
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error("Almacenamiento ocupado"));
      });
    }
    async function transact(mode, operation) {
      const db = await database();
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction("versions", mode);
          const request = operation(tx.objectStore("versions"));
          tx.oncomplete = () => resolve(request.result);
          tx.onerror = tx.onabort = () => reject(tx.error || new Error("Operación cancelada"));
        });
      } finally { db.close(); }
    }
    async function refreshVersions() {
      const records = await transact("readonly", store => store.getAll());
      versions.replaceChildren(new Option("Seleccione una versión", ""));
      for (const record of records.reverse()) {
        versions.add(new Option(new Date(record.savedAt).toLocaleString() + " — " + record.title, String(record.id)));
      }
    }
    const saveVersion = makeButton("Guardar versión", async () => {
      try {
        if (!editor.textContent.trim() && !editor.querySelector("img,table")) return;
        await transact("readwrite", store => store.add({
          html:editor.innerHTML, settings:documentSettings(), savedAt:new Date().toISOString(),
          title:(editor.querySelector("h1,h2")?.textContent || "Documento").slice(0,80)
        }));
        await refreshVersions();
        state.textContent = "Versión guardada";
      } catch { state.textContent = "No se pudo guardar la versión local."; }
    });
    const restoreVersion = makeButton("Abrir versión", async () => {
      try {
        if (!versions.value) return;
        const record = await transact("readonly", store => store.get(Number(versions.value)));
        if (!record || !window.confirm("¿Reemplazar el contenido actual por esta versión?")) return;
        synchronizeHistory();
        window.apaResetProtectedDocument?.();
        editor.innerHTML = record.html;
        restoreDocumentSettings(record.settings);
        lastRange = null;
        changed();
        state.textContent = "Versión recuperada";
      } catch { state.textContent = "No se pudo recuperar la versión."; }
    });
    const deleteVersion = makeButton("Eliminar versión", async () => {
      try {
        if (!versions.value || !window.confirm("¿Eliminar esta versión guardada?")) return;
        await transact("readwrite", store => store.delete(Number(versions.value)));
        await refreshVersions();
        state.textContent = "Versión eliminada";
      } catch { state.textContent = "No se pudo eliminar la versión."; }
    });
    group.append(label, restore, remove, saveVersion, versions, restoreVersion, deleteVersion, state);
    refreshVersions().catch(() => { state.textContent = "Historial local no disponible."; });
    panel.append(group);
  }
  function addRibbonTools() {
    const home = document.getElementById("word-ribbon-panel-inicio");
    const insert = document.getElementById("word-ribbon-panel-insertar");
    const review = document.getElementById("word-ribbon-panel-revisar");
    if (!home || !insert || !review) return;
    const edit = makeGroup("Find & Selection");
    edit.append(makeButton("Find", () => openSearch(false), "Ctrl+F"),
      makeButton("Replace", () => openSearch(true), "Ctrl+H"),
      makeButton("Select All", selectDocument));
    home.append(edit);

    const lists = makeGroup("Lists");
    const bullets = makeButton("Bullets", () => command("insertUnorderedList"));
    bullets.id = "wordBulletsButton";
    const numbering = makeButton("Numbering", () => command("insertOrderedList"));
    numbering.id = "wordNumberingButton";
    lists.append(bullets, numbering);
    home.append(lists);

    const character = makeGroup("Character");
    const family = document.createElement("select");
    family.id = "wordFontFamily";
    family.setAttribute("aria-label", "Font family");
    const familyDefault = document.createElement("option");
    familyDefault.textContent = "Font Family";
    familyDefault.value = "";
    family.append(familyDefault);
    for (const name of ["Times New Roman", "Arial", "Calibri", "Georgia", "Verdana"]) {
      const option = document.createElement("option");
      option.textContent = name;
      option.value = name;
      family.append(option);
    }
    family.addEventListener("change", () => {
      if (family.value) applySpanStyle("font-family", family.value);
      family.value = "";
    });
    character.append(family);
    const size = document.createElement("select");
    size.id = "wordFontSize";
    size.setAttribute("aria-label", "Font size in points");
    const placeholder = document.createElement("option");
    placeholder.textContent = "Font Size";
    placeholder.value = "";
    size.append(placeholder);
    for (const pts of [10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48]) {
      const option = document.createElement("option");
      option.value = String(pts);
      option.textContent = String(pts) + " pt";
      size.append(option);
    }
    size.addEventListener("change", () => {
      if (size.value) applySpanStyle("font-size", size.value + "pt");
      size.value = "";
    });
    character.append(size,
      makeButton("Strike", () => command("strikeThrough")),
      makeButton("Superscript", () => command("superscript")),
      makeButton("Subscript", () => command("subscript")));
    const fontColor = document.createElement("input");
    fontColor.type = "color";
    fontColor.value = "#222222";
    fontColor.title = "Font Color";
    fontColor.setAttribute("aria-label", "Font Color");
    fontColor.addEventListener("change", () => command("foreColor", fontColor.value));
    const highlight = document.createElement("input");
    highlight.type = "color";
    highlight.value = "#ffff00";
    highlight.title = "Text Highlight";
    highlight.setAttribute("aria-label", "Text Highlight");
    highlight.addEventListener("change", () => command("hiliteColor", highlight.value));
    character.append(fontColor, highlight);
    home.append(character);

    const reviewGroup = makeGroup("Navigation");
    reviewGroup.append(makeButton("Find", () => openSearch(false)),
      makeButton("Find and Replace", () => openSearch(true)));
    review.append(reviewGroup);

    const clip = makeGroup("Clipboard");
    clip.append(makeButton("Copy", () => command("copy"), "Ctrl+C"),
      makeButton("Cut", () => command("cut"), "Ctrl+X"));
    home.append(clip);

    const tableTools = makeGroup("Table Editing");
    const addRowTool = makeButton("Add Row", () => editTable("addRow"));
    addRowTool.id = "wordTableAddRow";
    const addColumnTool = makeButton("Add Column", () => editTable("addColumn"));
    addColumnTool.id = "wordTableAddColumn";
    const deleteRowTool = makeButton("Delete Row", () => editTable("deleteRow"));
    deleteRowTool.id = "wordTableDeleteRow";
    const deleteColumnTool = makeButton("Delete Column", () => editTable("deleteColumn"));
    deleteColumnTool.id = "wordTableDeleteColumn";
    tableTools.append(addRowTool, addColumnTool, deleteRowTool, deleteColumnTool);
    const alignment = document.createElement("select");
    alignment.setAttribute("aria-label", "Alineación vertical de celda");
    for (const [value,label] of [["","Alineación vertical"],["top","Superior"],["middle","Centro"],["bottom","Inferior"]]) alignment.add(new Option(label,value));
    alignment.addEventListener("change", () => {
      const cell = currentTableCell();
      if (cell && alignment.value) {
        synchronizeHistory();
        cell.style.verticalAlign = alignment.value;
        changed();
      } else if (!cell) report("Seleccione una celda de la tabla.", true);
      alignment.value = "";
    });
    const shade = document.createElement("input");
    shade.type = "color";
    shade.value = "#ffffff";
    shade.title = "Color de fondo de celda";
    shade.setAttribute("aria-label", shade.title);
    shade.addEventListener("change", () => {
      const cell = currentTableCell();
      if (!cell) { report("Seleccione una celda de la tabla.", true); return; }
      synchronizeHistory();
      cell.style.backgroundColor = shade.value;
      changed();
    });
    const clearShade = makeButton("Sin relleno", () => {
      const cell = currentTableCell();
      if (!cell) { report("Seleccione una celda de la tabla.", true); return; }
      synchronizeHistory();
      cell.style.removeProperty("background-color");
      changed();
    });
    tableTools.append(alignment, shade, clearShade);
    insert.append(tableTools);
    const imageTools = makeGroup("Formato de imagen");
    let selectedImage = null;
    const width = document.createElement("select");
    width.setAttribute("aria-label", "Ancho de imagen");
    for (const [value,label] of [["","Tamaño"],["25","25 %"],["50","50 %"],["75","75 %"],["100","100 %"],["original","Original"]]) width.add(new Option(label,value));
    function activeImage() {
      if (selectedImage && inside(selectedImage)) return selectedImage;
      report("Seleccione una imagen del documento.", true);
      return null;
    }
    width.addEventListener("change", () => {
      const img = activeImage();
      if (img && width.value) {
        synchronizeHistory();
        if (width.value === "original") {
          img.style.removeProperty("width");
          img.removeAttribute("width");
        } else img.style.width = width.value + "%";
        img.style.height = "auto";
        img.removeAttribute("height");
        img.style.maxWidth = "100%";
        changed();
      }
      width.value = "";
    });
    const alt = makeButton("Texto alternativo", () => {
      const img = activeImage();
      if (!img) return;
      const value = window.prompt("Describa la imagen para lectores de pantalla:", img.alt || "");
      if (value === null) return;
      synchronizeHistory();
      img.alt = value.trim();
      changed();
    });
    const position = document.createElement("select");
    position.setAttribute("aria-label", "Alineación de imagen");
    for (const [value,label] of [["","Alineación"],["left","Izquierda"],["center","Centro"],["right","Derecha"]]) position.add(new Option(label,value));
    position.addEventListener("change", () => {
      const img = activeImage();
      if (img && position.value) {
        synchronizeHistory();
        img.style.display = "block";
        img.style.marginLeft = position.value === "left" ? "0" : "auto";
        img.style.marginRight = position.value === "right" ? "0" : "auto";
        changed();
      }
      position.value = "";
    });
    imageTools.append(width, position, alt);
    imageTools.hidden = true;
    root().addEventListener("click", event => {
      selectedImage = event.target.closest?.("img") || null;
      imageTools.hidden = !selectedImage;
    });
    root().addEventListener("input", () => {
      if (!selectedImage || !inside(selectedImage)) { selectedImage = null; imageTools.hidden = true; }
    });
    root().addEventListener("apa-document-loaded", () => {
      selectedImage = null;
      imageTools.hidden = true;
    });
    insert.append(imageTools);
    const insertText = makeGroup("Date & Symbols");
    insertText.append(makeButton("Insert Date", () => {
      command("insertText", new Date().toLocaleDateString("en-US", {
        year: "numeric", month: "long", day: "numeric"
      }));
    }));
    const symbol = document.createElement("select");
    symbol.id = "wordInsertSymbol";
    symbol.setAttribute("aria-label", "Insert Symbol");
    const symbolPlaceholder = document.createElement("option");
    symbolPlaceholder.value = "";
    symbolPlaceholder.textContent = "Insert Symbol";
    symbol.append(symbolPlaceholder);
    for (const [label, value] of [
      ["Em dash —", "—"], ["En dash –", "–"], ["Degree °", "°"],
      ["Plus/minus ±", "±"], ["Approximately ≈", "≈"], ["Section §", "§"],
      ["Alpha α", "α"], ["Beta β", "β"], ["Gamma γ", "γ"],
      ["Delta Δ", "Δ"], ["Pi π", "π"], ["Micro µ", "µ"]
    ]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      symbol.append(option);
    }
    symbol.addEventListener("change", () => {
      if (symbol.value) command("insertText", symbol.value);
      symbol.value = "";
    });
    insertText.append(symbol);
    insert.append(insertText);
    const pages = makeGroup("Páginas");
    const pageBreak = makeButton("Salto de página", () => {
      const range = getRange();
      if (!range || !range.collapsed) { report("Coloque el cursor al inicio del párrafo.", true); return; }
      const node = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
      const block = node?.closest("p,h1,h2,h3,h4,h5,h6");
      if (!block || !inside(block) || block.closest("table,li,figure")) {
        report("Seleccione un párrafo fuera de tablas, listas y figuras.", true); return;
      }
      const prefix = document.createRange();
      prefix.selectNodeContents(block);
      prefix.setEnd(range.startContainer, range.startOffset);
      if (prefix.toString().trim() || prefix.cloneContents().querySelector("img")) {
        report("Coloque el cursor al inicio del párrafo para insertar el salto.", true); return;
      }
      if (block.previousElementSibling?.dataset.wordPageBreak === "true") return;
      synchronizeHistory();
      const marker = document.createElement("p");
      marker.dataset.wordPageBreak = "true";
      marker.contentEditable = "false";
      marker.setAttribute("aria-label", "Salto de página");
      marker.style.cssText = "border-top:1px dashed #94a3b8;text-align:center;font-size:11px;color:#64748b;text-indent:0;margin:12px 0;break-after:page";
      marker.textContent = "Salto de página";
      block.before(marker);
      changed();
    }, "Insertar antes del párrafo actual");
    pageBreak.id = "wordInsertPageBreak";
    pages.append(pageBreak, makeButton("Quitar salto anterior", () => {
      const range = getRange();
      const node = range?.startContainer.nodeType === 1 ? range.startContainer : range?.startContainer.parentElement;
      const block = node?.closest("p,h1,h2,h3,h4,h5,h6");
      const marker = block?.previousElementSibling;
      if (marker?.dataset.wordPageBreak !== "true" || !inside(marker)) {
        report("No hay un salto inmediatamente antes del párrafo.", true); return;
      }
      synchronizeHistory();
      marker.remove();
      changed();
    }));
    insert.append(pages);
    const pagination = makeGroup("Páginas");
    const pageBreak = makeButton("Salto de página", () => {
      const range = getRange();
      if (!range || !range.collapsed) { report("Coloque el cursor al final de un párrafo.", true); return; }
      const node = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
      const block = node?.closest("p,h1,h2,h3,h4,h5,h6");
      if (!block || !inside(block) || block.closest("table,li,figure") || block.dataset.wordPageBreak === "true") {
        report("Seleccione un párrafo fuera de tablas, listas y figuras.", true); return;
      }
      const tail = document.createRange();
      tail.selectNodeContents(block);
      tail.setStart(range.startContainer, range.startOffset);
      if (tail.toString().trim() || tail.cloneContents().querySelector("img")) {
        report("Coloque el cursor al final del párrafo para insertar el salto.", true); return;
      }
      synchronizeHistory();
      const marker = document.createElement("p");
      marker.dataset.wordPageBreak = "true";
      marker.style.cssText = "break-after:page;page-break-after:always;border-bottom:1px dashed #94a3b8;min-height:12px;margin:12px 0";
      marker.setAttribute("aria-label", "Salto de página");
      marker.append(document.createElement("br"));
      const next = document.createElement("p");
      next.append(document.createElement("br"));
      block.after(marker, next);
      const cursor = document.createRange();
      cursor.selectNodeContents(next);
      cursor.collapse(true);
      setSelection(cursor);
      changed();
    }, "Insertar salto después del párrafo actual");
    pageBreak.id = "wordInsertPageBreak";
    pagination.append(pageBreak);
    insert.append(pagination);
    const running = makeGroup("Encabezado y pie");
    for (const [key, caption] of [["header","Encabezado"],["footer","Pie de página"]]) {
      const field = document.createElement("input");
      field.type = "text";
      field.maxLength = 250;
      field.placeholder = caption;
      field.setAttribute("aria-label", caption + " del documento");
      field.id = "wordRunning" + key;
      field.addEventListener("input", () => {
        root().dataset[key === "header" ? "wordHeader" : "wordFooter"] = field.value;
        changed();
      });
      running.append(field);
    }
    root().addEventListener("apa-document-loaded", () => {
      for (const key of ["header","footer"]) {
        delete root().dataset[key === "header" ? "wordHeader" : "wordFooter"];
        document.getElementById("wordRunning" + key).value = "";
      }
    });
    insert.append(running);

    const spell = makeGroup("Proofing");
    const spellButton = makeButton("Spelling: On", () => {
      root().spellcheck = !root().spellcheck;
      spellButton.textContent = root().spellcheck ? "Spelling: On" : "Spelling: Off";
      spellButton.setAttribute("aria-pressed", String(root().spellcheck));
    }, "Use your browser's built-in spell checker");
    spellButton.setAttribute("aria-pressed", String(root().spellcheck !== false));
    spell.append(spellButton);
    review.append(spell);

    const view = document.getElementById("word-ribbon-panel-vista");
    if (view) {
      const navigation = makeGroup("Navigation");
      const outline = makeButton("Document Outline", openOutline);
      outline.id = "wordDocumentOutlineButton";
      navigation.append(outline);
      const marks = makeButton("Show Paragraph Marks", () => {
        const enabled = document.body.classList.toggle("word-show-paragraph-marks");
        marks.textContent = enabled ? "Hide Paragraph Marks" : "Show Paragraph Marks";
        marks.setAttribute("aria-pressed", String(enabled));
      });
      marks.setAttribute("aria-pressed", "false");
      navigation.append(marks);
      const focus = makeButton("Modo concentración", () => {
        const active = document.getElementById("wordFocusStyle");
        if (active) {
          active.remove();
          document.body.classList.remove("word-focus-mode");
          focus.setAttribute("aria-pressed", "false");
          return;
        }
        const style = document.createElement("style");
        style.id = "wordFocusStyle";
        style.textContent = "body.word-focus-mode #geminiAssistant,body.word-focus-mode .accessibility-controls,body.word-focus-mode #wordDocumentOutline,body.word-focus-mode #wordFindPanel {display:none!important}";
        document.head.append(style);
        document.body.classList.add("word-focus-mode");
        focus.setAttribute("aria-pressed", "true");
        root().focus({preventScroll:true});
      }, "Ocultar herramientas secundarias sin modificar el documento");
      focus.id = "wordFocusMode";
      focus.setAttribute("aria-pressed", "false");
      navigation.append(focus);
      const full = makeButton("Pantalla completa", async () => {
        try {
          if (document.fullscreenElement) await document.exitFullscreen();
          else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
          else report("Pantalla completa no disponible en este navegador.", true);
        } catch { report("No se pudo activar pantalla completa.", true); }
      });
      full.id = "wordFullscreen";
      full.setAttribute("aria-pressed", "false");
      document.addEventListener("fullscreenchange", () => full.setAttribute("aria-pressed", String(!!document.fullscreenElement)));
      navigation.append(full);
      view.append(navigation);
    }
    const file = document.getElementById("word-ribbon-panel-archivo");
    if (file) {
      const printing = makeGroup("Print");
      printing.append(makeButton("Print Document", () => window.print?.(), "Ctrl+P"));
      file.append(printing);
    }
  }
  function keydown(event) {
    const shortcut = (event.ctrlKey || event.metaKey) && !event.altKey;
    if (!shortcut) return;
    const key = String(event.key || "").toLowerCase();
    if (key === "z") {
      event.preventDefault();
      if (event.shiftKey) redo(); else undo();
    } else if (key === "y") {
      event.preventDefault(); redo();
    } else if (key === "f" || key === "h") {
      event.preventDefault(); openSearch(key === "h");
    } else if (key === "s") {
      const exportButton = document.getElementById("downloadDocxBtn");
      if (!exportButton?.disabled) {
        event.preventDefault();
        exportButton.click();
      }
    }
  }
  function init() {
    const el = root();
    if (!el || !shell() || document.getElementById("wordFindPanel")) return;
    ensureHistory();
    el.addEventListener("beforeinput", event => {
      if (event.inputType === "historyUndo" || event.inputType === "historyRedo") {
        event.preventDefault();
        if (event.inputType === "historyUndo") undo(); else redo();
        return;
      }
      ensureHistory();
    }, true);
    el.addEventListener("input", event => commit(event.inputType || ""));
    el.addEventListener("apa-document-loaded", () => {
      resetHistory();
      // Some import-specific figure/list formatters run after this listener.
      // Rebase once all synchronous import listeners have completed.
      if (typeof queueMicrotask === "function") queueMicrotask(resetHistory);
    });
    el.addEventListener("keyup", rememberSelection);
    el.addEventListener("mouseup", rememberSelection);
    el.addEventListener("keydown", keydown, true);
    document.addEventListener("selectionchange", rememberSelection);
    // Existing history toolbar buttons must use the same history as keyboard.
    for (const [name, action] of [["undo", undo], ["redo", redo]]) {
      shell().querySelectorAll('button[data-cmd="' + name + '"]').forEach(button => {
        button.addEventListener("click", event => {
          event.preventDefault();
          event.stopImmediatePropagation();
          action();
        }, true);
      });
    }
    makeSearchPanel();
    addRibbonTools();
    installDocumentStatus();
    installLocalRecovery();
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && searchPanel && !searchPanel.hidden) {
        event.preventDefault();
        closeSearch();
      }
    }, true);
    window.EstiloAPAWordTools = {
      undo, redo, resetHistory, find: () => openSearch(false),
      replace: () => openSearch(true), selectAll: selectDocument,
      historyState: () => ({ length: entries.length, index })
    };
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
