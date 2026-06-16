import express from 'express';
import cors from 'cors';

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

function todayISO() {
        const d = new Date();
        const pad = (x) => String(x).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function normalizeText(s) {
        return String(s || '')
                .toLowerCase()
                .replace(/\s+/g, ' ')
                .trim();
}

function parseAmount(text) {
        // supports: 25000, 25.000, 25,000, 25rb, 25 ribu, 2k
        const t = normalizeText(text);

        // capture main number and optional multiplier unit
        const m = t.match(/(?:^|\D)(\d{1,3}(?:[\.,]\d{3})*|\d+)(?:\s*(rb|ribu|k)?\b)?/);
        if (!m) return null;

        let raw = m[1].replace(/\./g, '').replace(/,/g, '');
        let mult = 1;

        const unit = m[2];
        if (unit === 'rb' || unit === 'ribu') mult = 1000;
        if (unit === 'k') mult = 1000;

        const num = Number(raw) * mult;
        return Number.isFinite(num) ? num : null;
}

function parseDate(text) {
        const t = String(text || '');

        // YYYY-MM-DD or YYYY/MM/DD
        const m1 = t.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
        if (m1) {
                const y = m1[1];
                const mm = String(m1[2]).padStart(2, '0');
                const dd = String(m1[3]).padStart(2, '0');
                return `${y}-${mm}-${dd}`;
        }

        // DD-MM-YYYY or DD/MM/YYYY
        const m2 = t.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
        if (m2) {
                const dd = String(m2[1]).padStart(2, '0');
                const mm = String(m2[2]).padStart(2, '0');
                const y = m2[3];
                return `${y}-${mm}-${dd}`;
        }

        return null;
}

function detectType(text) {
        const t = normalizeText(text);
        const income = /(pemasukan|income|gaji|dibayar|bayar|menerima|terima|refund|bonus|jual|pendapatan)/i;
        const expense = /(pengeluaran|expense|belanja|makan|minum|transport|bensin|tol|sewa|tagihan|listrik|internet|pulsa|kopi|biaya|hutang|uang keluar)/i;

        if (income.test(t) && !expense.test(t)) return 'pemasukan';
        if (expense.test(t) && !income.test(t)) return 'pengeluaran';
        if (/keluar|out/i.test(t)) return 'pengeluaran';
        return null;
}

function guessCategory(text) {
        const t = normalizeText(text);
        const rules = [
                { re: /(makan|minum|kopi|ngopi)/i, cat: 'Makan & Minum' },
                { re: /(transport|bensin|tol|angkot|grab|ojek|uber)/i, cat: 'Transport' },
                { re: /(listrik|tagihan listrik|pln)/i, cat: 'Tagihan' },
                { re: /(internet|wifi)/i, cat: 'Tagihan' },
                { re: /(sewa)/i, cat: 'Sewa' },
                { re: /(pulsa|paket data)/i, cat: 'Komunikasi' },
                { re: /(gaji|salary)/i, cat: 'Gaji' },
                { re: /(belanja|shop|shopping)/i, cat: 'Belanja' },
                { re: /(kesehatan|obat|dokter)/i, cat: 'Kesehatan' },
                { re: /(pendapatan|jualan|jual)/i, cat: 'Pendapatan' }
        ];

        for (const r of rules) if (r.re.test(t)) return r.cat;

        const m = t.match(/(?:kategori|catatan)\s*[:\-]?\s*([^,\n]+)/i);
        if (m?.[1]) return m[1].trim().slice(0, 40);
        return null;
}

function stripExtra(text) {
        return String(text || '').replace(/\s+/g, ' ').trim();
}

function buildReply({ entries, questions }) {
        // Wajib JSON valid saja
        return JSON.stringify({ entries, questions });
}

function parseChatToEntries(userText) {
        const type = detectType(userText);
        const amount = parseAmount(userText);
        const date = parseDate(userText) || todayISO();
        const category = guessCategory(userText);

        const questions = [];
        if (!type) questions.push('Tolong sebutkan ini pemasukan atau pengeluaran.');
        if (amount === null) questions.push('Tolong sebutkan nominal/jumlahnya (mis. 25000 atau 25rb).');
        if (!category) questions.push('Tolong sebutkan kategori (mis. Makan, Transport, Gaji).');

        const entries = [];

        if (questions.length === 0) {
                // catatan: sisa teks setelah menyingkirkan pola angka/tanggal/kata kunci sederhana
                const note = stripExtra(userText)
                        .replace(/(\d{4}[-/\.]\d{1,2}[-/\.]\d{1,2})/g, '')
                        .replace(/(\d{1,3}(?:[\.,]\d{3})*|\d+)(\s*(rb|ribu|k)\b)?/gi, '')
                        .replace(/(pemasukan|pengeluaran|income|expense|gaji|makan|minum|transport|belanja|sewa|tagihan|listrik|internet|pulsa|pendapatan)/gi, '')
                        .trim();

                entries.push({
                        type,
                        date,
                        category,
                        amount,
                        note: note || ''
                });
        }

        return buildReply({ entries, questions });
}

// POST /api/chat (fully offline, rule-based)
// Body: { messages: [{ role: 'user'|'assistant', content: string }] }
// Returns: { reply: string (JSON valid saja) }
app.post('/api/chat', (req, res) => {
        try {
                const { messages } = req.body || {};
                if (!Array.isArray(messages) || messages.length === 0) {
                        return res.status(400).json({ error: 'messages harus berupa array dan tidak kosong' });
                }

                // ambil input user terakhir
                const lastUser = [...messages].reverse().find((m) => m?.role === 'user')?.content || '';
                const reply = parseChatToEntries(lastUser);
                res.json({ reply });
        } catch (err) {
                res.status(500).json({ error: err?.message || String(err) });
        }
});

const PORT = process.env.PORT || 8080;
app.use(express.static('public'));

app.listen(PORT, () => {
        console.log(`Server berjalan di http://localhost:${PORT}`);
});

