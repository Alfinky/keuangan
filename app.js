const STORAGE_KEY = 'finance_entries_v1';

const $ = (sel) => document.querySelector(sel);

const fmtIDR = (n) => {
    const num = Number(n || 0);
    return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR' }).format(num);
};

function loadEntries() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch {
        return [];
    }
}

function saveEntries(entries) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
}

function computeTotals(entries) {
    let income = 0;
    let expense = 0;
    for (const e of entries) {
        const amt = Number(e.amount || 0);
        if (e.type === 'pemasukan') income += amt;
        else if (e.type === 'pengeluaran') expense += amt;
    }
    return { income, expense, balance: income - expense };
}

function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({
        '&': '&amp;',
        '<': '<',
        '>': '>',
        '"': '"',
        "'": '&#39;'
    }[c]));
}

function renderDashboardTable(entries) {
    const sorted = [...entries].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const { income, expense, balance } = computeTotals(sorted);

    $('#totalIncome').textContent = fmtIDR(income);
    $('#totalExpense').textContent = fmtIDR(expense);
    $('#balance').textContent = fmtIDR(balance);

    const body = $('#txBody');
    if (!body) return;
    body.innerHTML = '';

    for (const e of sorted) {
        const tr = document.createElement('tr');
        tr.innerHTML = `
      <td>${e.date || '-'}</td>
      <td>${e.type || '-'}</td>
      <td>${escapeHtml(e.category || '-')}</td>
      <td>${escapeHtml(e.note || '')}</td>
      <td class="right">${fmtIDR(e.amount)}</td>
      <td>
        <button class="trash" data-id="${e.id}" title="Hapus">🗑️</button>
      </td>
    `;
        body.appendChild(tr);
    }

    body.querySelectorAll('.trash').forEach((btn) => {
        btn.addEventListener('click', () => {
            const id = btn.getAttribute('data-id');
            const next = entries.filter((x) => x.id !== id);
            saveEntries(next);
            entries.splice(0, entries.length, ...next);
            renderDashboardTable(entries);
            // kalau sedang di chat, tidak ganggu
        });
    });
}

function renderHistory(entries) {
    const tableBody = $('#txBodyHistory');
    if (!tableBody) return;

    const sorted = [...entries].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    tableBody.innerHTML = '';

    for (const e of sorted) {
        const tr = document.createElement('tr');
        tr.innerHTML = `
      <td>${e.date || '-'}</td>
      <td>${e.type || '-'}</td>
      <td>${escapeHtml(e.category || '-')}</td>
      <td>${escapeHtml(e.note || '')}</td>
      <td class="right">${fmtIDR(e.amount)}</td>
      <td></td>
    `;
        tableBody.appendChild(tr);
    }
}

function appendChat(role, text) {
    const log = $('#chatLog');
    if (!log) return;

    const msg = document.createElement('div');
    msg.className = 'msg ' + (role === 'user' ? 'user' : 'ai');
    msg.innerHTML = `<div class="bubble">${escapeHtml(text)}</div>`;
    log.appendChild(msg);
    log.scrollTop = log.scrollHeight;
}

function safeParseJSON(text) {
    const match = text.match(/\{[\s\S]*\}/);
    const jsonText = match ? match[0] : text;
    return JSON.parse(jsonText);
}

async function callAI(messages) {
    const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages })
    });

    if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error || 'Gagal memanggil AI');
    }

    return res.json();
}

function showView(viewId) {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    document.getElementById(viewId)?.classList.add('active');

    const map = {
        viewChat: 'tabChat',
        viewDashboard: 'tabDashboard',
        viewHistory: 'tabHistory'
    };

    document.querySelectorAll('.bn-btn').forEach((b) => b.classList.remove('bn-active'));
    document.getElementById(map[viewId])?.classList.add('bn-active');

    if (viewId === 'viewHistory') {
        renderHistory(window.__entries || []);
    }
}

(function setupNav() {
    $('#tabChat')?.addEventListener('click', () => showView('viewChat'));
    $('#tabDashboard')?.addEventListener('click', () => showView('viewDashboard'));
    $('#tabHistory')?.addEventListener('click', () => showView('viewHistory'));

    // default view
    showView('viewChat');
})();

(async function init() {
    const entries = loadEntries();
    window.__entries = entries;

    renderDashboardTable(entries);
    renderHistory(entries);

    // header actions
    $('#btnReset')?.addEventListener('click', () => {
        if (!confirm('Hapus semua data transaksi?')) return;
        saveEntries([]);
        entries.splice(0, entries.length);
        renderDashboardTable(entries);
        renderHistory(entries);
        $('#chatLog') && ($('#chatLog').innerHTML = '');
        showView('viewChat');
    });

    $('#btnShare')?.addEventListener('click', async () => {
        const payload = `Total saldo: ${fmtIDR(computeTotals(entries).balance)}\nTransaksi: ${entries.length}`;
        try {
            await navigator.clipboard.writeText(payload);
            appendChat('ai', 'Ringkasan berhasil disalin ke clipboard.');
        } catch {
            appendChat('ai', payload);
        }
    });

    const chatHistory = [];

    $('#chatForm')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();

        const input = $('#chatInput');
        const userText = input?.value?.trim();
        if (!userText) return;

        appendChat('user', userText);
        input.value = '';

        chatHistory.push({ role: 'user', content: userText });

        try {
            appendChat('ai', 'Memproses...');
            const log = $('#chatLog');
            const loadingNode = log?.lastChild;

            const { reply } = await callAI(chatHistory);

            if (loadingNode && loadingNode.parentNode) log.removeChild(loadingNode);

            let parsed;
            try {
                parsed = safeParseJSON(reply);
            } catch {
                appendChat('ai', reply);
                chatHistory.push({ role: 'assistant', content: reply });
                return;
            }

            const questions = parsed.questions || [];
            const newEntries = parsed.entries || [];

            if (questions.length) appendChat('ai', 'Pertanyaan: ' + questions.join(' | '));

            const mapped = newEntries
                .filter((x) => x && x.date && x.category && Number.isFinite(Number(x.amount)) && (x.type === 'pemasukan' || x.type === 'pengeluaran'))
                .map((x) => ({
                    id: crypto.randomUUID(),
                    type: x.type,
                    date: x.date,
                    category: x.category,
                    amount: Number(x.amount),
                    note: x.note || ''
                }));

            if (mapped.length) {
                const next = [...mapped, ...entries];
                saveEntries(next);
                entries.splice(0, entries.length, ...next);

                renderDashboardTable(entries);
                renderHistory(entries);

                appendChat('ai', `Berhasil menambahkan ${mapped.length} transaksi.`);
            } else if (!questions.length) {
                appendChat('ai', 'Tidak ada transaksi baru yang dihasilkan.');
            }

            chatHistory.push({ role: 'assistant', content: reply });
        } catch (err) {
            appendChat('ai', String(err?.message || err));
        }
    });
})();

