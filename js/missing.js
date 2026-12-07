// Сравнение исходных словников с Викисловарём.
let missingManifestRequest;

function loadMissingManifest() {
    missingManifestRequest ??= fetch('data/missing/manifest.json', { cache: 'no-cache' })
        .then(response => {
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return response.json();
        }).catch(error => {
            missingManifestRequest = undefined;
            throw error;
        });
    return missingManifestRequest;
}

function appendMissingComparison(container, dictionary) {
    if (dictionary.id === 'wiktionary') return;
    // Нативный раскрывающийся блок: по умолчанию закрыт.
    const disclosure = document.createElement('details');
    disclosure.className = 'group';
    const summary = document.createElement('summary');
    summary.style.cursor = 'pointer';
    summary.style.color = 'var(--primary)';
    summary.style.borderBottom = '3px solid var(--primary)';
    summary.style.paddingBottom = '7px';
    const heading = document.createElement('h2');
    heading.textContent = 'Сравнение с Викисловарём';
    heading.style.display = 'inline';
    heading.style.border = 'none';
    heading.style.padding = '0';
    heading.style.margin = '0';
    summary.append(heading);
    const panel = document.createElement('div');
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = 'Загрузка статистики…';
    panel.append(status);
    disclosure.append(summary, panel);
    container.append(disclosure);
    const format = n => n.toLocaleString('ru-RU');

    function addRow(label, value) {
        const row = document.createElement('div');
        row.className = 'detail-row';
        const title = document.createElement('div');
        title.className = 'detail-label';
        title.textContent = label;
        const body = document.createElement('div');
        body.textContent = value;
        row.append(title, body);
        panel.insertBefore(row, status);
    }

    let requested = false;
    disclosure.addEventListener('toggle', () => {
        if (!disclosure.open || requested) return;
        requested = true;
        status.textContent = 'Загрузка статистики…';
        loadMissingManifest().then(manifest => {
            const stats = Object.hasOwn(manifest, dictionary.id) ? manifest[dictionary.id] : null;
            if (!stats) {
                status.textContent = 'Сравнение для этого словаря пока не сформировано.';
                return;
            }
            addRow('Заголовков в исходном словнике', format(stats.total));
            addRow('Есть в Викисловаре', format(stats.present));
            addRow('Нет в Викисловаре', format(stats.missing));
            const coverage = stats.total ? (100 * stats.present / stats.total).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' %' : '—';
            addRow('Покрытие Викисловарём', coverage);
            status.textContent = 'Регистр и Е/Ё различаются; ударения игнорируются. Сравнение с локальным словником, а не с текущим состоянием сайта Викисловаря.';
            if (!stats.missing) return;
            const url = 'data/missing/' + encodeURIComponent(stats.file);
            const actions = document.createElement('div');
            actions.className = 'detail-row';
            const toggle = document.createElement('button');
            toggle.className = 'back-button';
            toggle.textContent = 'Показать отсутствующие слова';
            toggle.setAttribute('aria-expanded', 'false');
            const download = document.createElement('a');
            download.href = url;
            download.download = dictionary.id + '_missing_wiktionary.txt';
            download.textContent = 'Скачать список (TXT)';
            actions.append(toggle, document.createTextNode('  '), download);
            panel.append(actions);
            const viewer = document.createElement('div');
            viewer.className = 'hidden';
            panel.append(viewer);
            let loaded = false;
            let loading = false;
            toggle.addEventListener('click', async () => {
                const open = viewer.classList.toggle('hidden') === false;
                toggle.setAttribute('aria-expanded', String(open));
                toggle.textContent = open ? 'Скрыть отсутствующие слова' : 'Показать отсутствующие слова';
                if (!open || loaded || loading) return;
                loading = true;
                viewer.textContent = 'Загрузка списка…';
                try {
                    const response = await fetch(url);
                    if (!response.ok) throw new Error(`HTTP ${response.status}`);
                    const words = (await response.text()).split(/\r?\n/u).filter(Boolean);
                    if (words.length !== stats.missing) throw new Error('Количество заголовков не совпадает со статистикой.');
                    renderMissingWords(viewer, words);
                    loaded = true;
                } catch (error) {
                    viewer.textContent = 'Не удалось загрузить список. Сверните и откройте его повторно.';
                    console.error(error);
                } finally {
                    loading = false;
                }
            });
        }).catch(error => {
            status.textContent = 'Не удалось загрузить статистику сравнения. Сверните и откройте блок повторно.';
            requested = false;
            console.error(error);
        });
    });
}

function renderMissingWords(container, words) {
    const perPage = 100;
    const searchBox = document.createElement('div');
    searchBox.className = 'search';
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'Поиск по списку отсутствующих слов';
    input.setAttribute('aria-label', input.placeholder);
    searchBox.append(input);
    const count = document.createElement('p');
    count.setAttribute('aria-live', 'polite');
    const list = document.createElement('div');
    list.className = 'word-list';
    const pagination = document.createElement('div');
    pagination.className = 'pagination';
    const previous = document.createElement('button');
    previous.textContent = '← Назад';
    const pageInfo = document.createElement('span');
    const next = document.createElement('button');
    next.textContent = 'Вперёд →';
    pagination.append(previous, pageInfo, next);
    container.replaceChildren(searchBox, count, list, pagination);
    let page = 1;
    let filtered = words;
    const key = text => text.normalize('NFD').replace(/\u0301/gu, '').normalize('NFC').toLowerCase();
    const keys = words.map(key);

    function render() {
        const pages = Math.ceil(filtered.length / perPage);
        count.textContent = 'Найдено: ' + filtered.length.toLocaleString('ru-RU');
        list.replaceChildren();
        const fragment = document.createDocumentFragment();
        for (const word of filtered.slice((page - 1) * perPage, page * perPage)) {
            const item = document.createElement('div');
            item.className = 'word-item';
            item.textContent = word;
            fragment.append(item);
        }
        list.append(fragment);
        pagination.classList.toggle('hidden', pages <= 1);
        previous.disabled = page <= 1;
        next.disabled = page >= pages;
        pageInfo.textContent = `${page} / ${pages}`;
    }
    input.addEventListener('input', () => {
        const query = key(input.value.trim());
        filtered = query ? words.filter((_, i) => keys[i].includes(query)) : words;
        page = 1;
        render();
    });
    previous.addEventListener('click', () => { if (page > 1) { page--; render(); } });
    next.addEventListener('click', () => { if (page * perPage < filtered.length) { page++; render(); } });
    render();
}
