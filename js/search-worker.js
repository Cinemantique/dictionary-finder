importScripts("utils.js");

const indexUrl = new URL("../data/search/", self.location.href);
const compare = new Intl.Collator("ru").compare;
const pendingParts = new Map();
let manifestRequest;
let savedSearch;

function reverse(value) { return Array.from(value).reverse().join(""); }

async function fetchJson(filename, compressed = false) {
    const response = await fetch(new URL(filename, indexUrl));
    if (!response.ok) throw new Error("Не удалось загрузить часть индекса.");
    if (!compressed) return response.json();
    const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).json();
}

function readManifest(filename) {
    manifestRequest ??= fetchJson(filename).catch(error => {
        manifestRequest = undefined;
        throw error;
    });
    return manifestRequest;
}

function readPart(part) {
    if (!pendingParts.has(part.file)) {
        const request = fetchJson(part.file, true).catch(error => {
            pendingParts.delete(part.file);
            throw error;
        });
        pendingParts.set(part.file, request);
    }
    return pendingParts.get(part.file);
}

function partsWithPrefix(parts, prefix) {
    return parts.filter(({ first, last }) =>
        last >= prefix && (first < prefix || first.startsWith(prefix))
    );
}

async function readHeadwords(manifest, word) {
    const key = normalize(word, false);
    const part = manifest.prefix.find(({ first, last }) => key >= first && key <= last);
    if (!part) return [];
    const groups = await readPart(part);
    return Object.hasOwn(groups, key) ? groups[key] : [];
}

async function matchingHeadwords(manifest, word, distinguishYo) {
    const entries = await readHeadwords(manifest, word);
    if (!distinguishYo) return entries;
    const key = normalize(word, true);
    return entries.filter(([headword]) => normalize(headword, true) === key);
}

function allowedNumbers(manifest, ids) {
    if (ids == null) return null;
    const selected = new Set(ids);
    return new Set(manifest.dictionaryIds.flatMap((id, number) => selected.has(id) ? [number] : []));
}

function filterNumbers(numbers, allowed) {
    return allowed === null ? numbers : numbers.filter(number => allowed.has(number));
}

async function lookup(manifest, word, distinguishYo, allowed) {
    const entries = await matchingHeadwords(manifest, word, distinguishYo);
    // При ограничении показываем только словари исходного заголовка.
    const matching = allowed === null ? entries : entries.filter(([headword]) => headword === word);
    const numbers = new Set(matching.flatMap(([, ...ids]) => filterNumbers(ids, allowed)));
    return Array.from(numbers, number => manifest.dictionaryIds[number]);
}

async function exactMatches(manifest, query, distinguishYo, allowed) {
    const entries = await matchingHeadwords(manifest, query, distinguishYo);
    return entries.flatMap(([word, ...numbers]) => {
        const ids = filterNumbers(numbers, allowed);
        return ids.length ? [[word, ids.length, ids.map(number => manifest.dictionaryIds[number])]] : [];
    }).sort(([left], [right]) => compare(left, right));
}

function countsFor(group) {
    const strict = new Map();
    const loose = new Set();
    for (const [word, ...numbers] of group) {
        const key = normalize(word, true);
        if (!strict.has(key)) strict.set(key, new Set());
        for (const number of numbers) {
            strict.get(key).add(number);
            loose.add(number);
        }
    }
    return group.map(([word]) => [word, strict.get(normalize(word, true)).size, loose.size]);
}

function selectParts(manifest, query, regex) {
    if (regex) return { parts: manifest.suffix, fromPrefix: false };
    const prefix = normalize(query.split(/[*?]/u, 1)[0], false);
    const suffix = reverse(normalize(/[^*?]*$/u.exec(query)[0], false));
    const ending = partsWithPrefix(manifest.suffix, suffix);
    if (!prefix) return { parts: ending, fromPrefix: false };
    const beginning = partsWithPrefix(manifest.prefix, prefix);
    const size = parts => parts.reduce((total, part) => total + part.bytes, 0);
    return size(beginning) <= size(ending)
        ? { parts: beginning, fromPrefix: true }
        : { parts: ending, fromPrefix: false };
}

// Существующий суффиксный индекс хранит только количества, не ID словарей.
// Для ограниченного поиска используем части префиксного индекса с ID.
async function restrictedMatches(manifest, query, regex, matchesWord, allowed) {
    const prefix = regex ? "" : normalize(query.split(/[*?]/u, 1)[0], false);
    const parts = prefix ? partsWithPrefix(manifest.prefix, prefix) : manifest.prefix;
    const matches = [];
    for (let start = 0; start < parts.length; start += 6) {
        const slice = parts.slice(start, start + 6);
        // Не держим весь распакованный префиксный индекс в памяти при широком запросе.
        const batch = await Promise.all(slice.map(part => pendingParts.get(part.file) ?? fetchJson(part.file, true)));
        for (const part of batch) {
            for (const group of Object.values(part)) {
                for (const [word, ...numbers] of group) {
                    const ids = filterNumbers(numbers, allowed);
                    if (ids.length && matchesWord(word)) matches.push([word, ids.length, ids.map(number => manifest.dictionaryIds[number])]);
                }
            }
        }
    }
    return matches.sort(([left], [right]) => compare(left, right));
}

async function search(manifest, { query, regex, distinguishYo, dictionaryIds }) {
    const allowed = allowedNumbers(manifest, dictionaryIds);
    if (allowed !== null && !allowed.size) return [];
    if (!regex && !/[*?]/u.test(query)) return exactMatches(manifest, query, distinguishYo, allowed);
    const pattern = regex ? prepareRegex(query, distinguishYo) : null;
    const matchesWord = pattern ? word => pattern.test(word) : wildcardMatcher(query, distinguishYo);
    if (allowed !== null) return restrictedMatches(manifest, query, regex, matchesWord, allowed);
    const { parts, fromPrefix } = selectParts(manifest, query, regex);
    const matches = [];
    // Оригинальный быстрый алгоритм для всех словарей.
    for (let start = 0; start < parts.length; start += 6) {
        const batch = await Promise.all(parts.slice(start, start + 6).map(readPart));
        for (const part of batch) {
            if (fromPrefix) {
                for (const group of Object.values(part)) {
                    if (group.some(([word]) => matchesWord(word))) {
                        for (const [word, strict, loose] of countsFor(group)) {
                            if (matchesWord(word)) matches.push([word, distinguishYo ? strict : loose]);
                        }
                    }
                }
            } else {
                for (const [word, strict, loose = strict] of part) {
                    if (matchesWord(word)) matches.push([word, distinguishYo ? strict : loose]);
                }
            }
        }
    }
    matches.sort(([left], [right]) => compare(left, right));
    return matches;
}

self.onmessage = async ({ data: { id, action, payload, manifest } }) => {
    try {
        const index = await readManifest(manifest);
        let result;
        if (action === "lookup") {
            result = await lookup(index, payload.word, payload.distinguishYo, allowedNumbers(index, payload.dictionaryIds));
        } else {
            const { query, regex, distinguishYo, page, pageSize, dictionaryIds } = payload;
            const key = JSON.stringify([query, regex, distinguishYo, dictionaryIds == null ? null : [...new Set(dictionaryIds)].sort()]);
            if (savedSearch?.key !== key) {
                const request = search(index, payload).catch(error => {
                    if (savedSearch?.key === key) savedSearch = undefined;
                    throw error;
                });
                savedSearch = { key, request };
            }
            const matches = await savedSearch.request;
            const start = (page - 1) * pageSize;
            result = { total: matches.length, entries: matches.slice(start, start + pageSize) };
        }
        self.postMessage({ id, result });
    } catch (error) {
        self.postMessage({ id, error: error.message });
    }
};
