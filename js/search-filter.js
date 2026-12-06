// null = все словари; массив = конкретный набор идентификаторов (включая пустой).
const scopeStorageKey = "dictionary-finder.search-scope.v1";
const scopeRoot = document.getElementById("dictionary-scope");
const scopeToggle = document.getElementById("scope-toggle");
const scopePanel = document.getElementById("scope-panel");
const scopeLabel = document.getElementById("scope-label");
const scopeTree = document.getElementById("scope-tree");
const scopeAll = document.getElementById("scope-all");
const scopeClear = document.getElementById("scope-clear");
const scopeApply = document.getElementById("scope-apply");
const scopeCount = document.getElementById("scope-count");
const scopeExpanded = new Set();
let appliedScope = null;
let draftScope = new Set();
let scopeIds = [];
let scopeReady = false;
let scopeOpenVersion = 0;
let scopeGroups = [];
let scopeItems = [];

try {
    const stored = JSON.parse(localStorage.getItem(scopeStorageKey));
    if (Array.isArray(stored) && stored.every(id => typeof id === "string")) {
        appliedScope = [...new Set(stored)].sort();
    }
} catch (_) { /* Хранилище может быть недоступно. */ }

function updateScopeLabel() {
    if (appliedScope === null) scopeLabel.textContent = "Все словари";
    else if (!appliedScope.length) scopeLabel.textContent = "Словари не выбраны";
    else if (appliedScope.length === 1 && scopeReady) scopeLabel.textContent = dictionaries[appliedScope[0]]?.name || "Выбран 1 словарь";
    else scopeLabel.textContent = `Выбрано словарей: ${appliedScope.length.toLocaleString("ru-RU")}`;
}
updateScopeLabel();

async function prepareScope() {
    if (!scopeReady) {
        await loadCatalog();
        scopeIds = Object.keys(dictionaries);
        if (appliedScope !== null) {
            const valid = new Set(scopeIds);
            appliedScope = appliedScope.filter(id => valid.has(id));
            if (appliedScope.length === scopeIds.length && scopeIds.length) appliedScope = null;
        }
        scopeReady = true;
        updateScopeLabel();
    }
}

// Захват неизменяемого набора для запроса и его следующих страниц.
async function getSearchScope() {
    if (appliedScope !== null) await prepareScope();
    return appliedScope === null ? null : [...appliedScope];
}

function setScopeChecks(input, ids) {
    const count = ids.reduce((n, id) => n + Number(draftScope.has(id)), 0);
    input.checked = count === ids.length && ids.length > 0;
    input.indeterminate = count > 0 && count < ids.length;
    return count;
}

function refreshScopeChecks() {
    setScopeChecks(scopeAll, scopeIds);
    for (const { input, ids, count } of scopeGroups) count.textContent = `${setScopeChecks(input, ids)}/${ids.length}`;
    for (const { input, id } of scopeItems) input.checked = draftScope.has(id);
    scopeCount.textContent = `Выбрано: ${draftScope.size} из ${scopeIds.length}`;
}

function changeScope(ids, checked) {
    for (const id of ids) checked ? draftScope.add(id) : draftScope.delete(id);
    refreshScopeChecks();
}

function checkboxLabel(text, className) {
    const label = document.createElement("label");
    if (className) label.className = className;
    const input = document.createElement("input");
    input.type = "checkbox";
    const name = document.createElement("span");
    name.textContent = text;
    label.append(input, name);
    return { label, input };
}

function renderScopeTree() {
    scopeTree.replaceChildren();
    scopeGroups = [];
    scopeItems = [];
    const grouped = new Map();
    for (const [id, dictionary] of Object.entries(dictionaries)) {
        const typeIds = dictionary.types?.length ? dictionary.types : ["__other__"];
        for (const type of new Set(typeIds)) {
            if (!grouped.has(type)) grouped.set(type, []);
            grouped.get(type).push(id);
        }
    }
    const order = typeof TYPE_ORDER === "undefined" ? [] : TYPE_ORDER;
    const name = id => types[id]?.name || (id === "__other__" ? "Другие словари" : id);
    const compare = new Intl.Collator("ru").compare;
    const typeOrder = [...order.filter(id => grouped.has(id)), ...[...grouped.keys()].filter(id => !order.includes(id)).sort((a,b) => compare(name(a),name(b)))];
    for (const type of typeOrder) {
        const ids = grouped.get(type).sort((a,b) => compare(dictionaries[a].name,dictionaries[b].name));
        const group = document.createElement("div");
        group.className = "scope-group";
        const row = document.createElement("div");
        row.className = "scope-group-row";
        const expand = document.createElement("button");
        expand.type = "button";
        expand.className = "scope-expand";
        expand.setAttribute("aria-label", `Раскрыть или свернуть: ${name(type)}`);
        const items = document.createElement("div");
        items.className = "scope-items";
        function showItems() {
            const expanded = scopeExpanded.has(type);
            expand.textContent = expanded ? "▾" : "▸";
            expand.setAttribute("aria-expanded", String(expanded));
            items.classList.toggle("hidden", !expanded);
        }
        expand.addEventListener("click", () => {
            if (scopeExpanded.has(type)) scopeExpanded.delete(type); else scopeExpanded.add(type);
            showItems();
        });
        const { label, input } = checkboxLabel(name(type), "scope-group-title");
        input.addEventListener("change", () => changeScope(ids, input.checked));
        const count = document.createElement("span");
        count.className = "scope-group-count";
        scopeGroups.push({input, ids, count});
        row.append(expand, label, count);
        for (const id of ids) {
            const item = checkboxLabel(dictionaries[id].name);
            item.input.addEventListener("change", () => changeScope([id], item.input.checked));
            scopeItems.push({ input: item.input, id });
            items.append(item.label);
        }
        showItems();
        group.append(row, items);
        scopeTree.append(group);
    }
    refreshScopeChecks();
}

function closeScope(focus = false) {
    scopeOpenVersion++;
    scopePanel.classList.add("hidden");
    scopeToggle.setAttribute("aria-expanded", "false");
    if (focus) scopeToggle.focus();
}

async function openScope() {
    const version = ++scopeOpenVersion;
    scopePanel.classList.remove("hidden");
    scopeToggle.setAttribute("aria-expanded", "true");
    scopeAll.disabled = scopeClear.disabled = scopeApply.disabled = true;
    scopeTree.textContent = "Загрузка словарей…";
    scopeCount.textContent = "";
    try {
        await prepareScope();
        if (version !== scopeOpenVersion) return;
        draftScope = new Set(appliedScope ?? scopeIds);
        renderScopeTree();
        scopeAll.disabled = scopeClear.disabled = scopeApply.disabled = false;
    } catch (error) {
        if (version === scopeOpenVersion) scopeTree.textContent = `${error.message} Закройте список и откройте снова.`;
    }
}

scopeToggle.addEventListener("click", () => scopePanel.classList.contains("hidden") ? void openScope() : closeScope());
scopeAll.addEventListener("change", () => changeScope(scopeIds, scopeAll.checked));
scopeClear.addEventListener("click", () => changeScope(scopeIds, false));
scopeApply.addEventListener("click", () => {
    const next = draftScope.size === scopeIds.length ? null : [...draftScope].sort();
    const changed = JSON.stringify(next) !== JSON.stringify(appliedScope);
    appliedScope = next;
    try { localStorage.setItem(scopeStorageKey, JSON.stringify(appliedScope)); } catch (_) {}
    updateScopeLabel();
    closeScope(true);
    if (changed) resetSearchForScope();
});
document.addEventListener("click", event => {
    if (!scopePanel.classList.contains("hidden") && !scopeRoot.contains(event.target)) closeScope();
});
document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !scopePanel.classList.contains("hidden")) closeScope(true);
});
