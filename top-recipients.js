// ── Top recipients / senders card ─────────────────────────────────────────
// "Sent to" and "Received from" tabs, Amount/Count toggle, bank chip next
// to each name, and per-month (or per-week) rates based on the statement's
// date range. Runs fully in-browser, nothing is logged or stored.
(function () {
  const esc = s => String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Names that are really products/fees, not people
  const NOISE = /OWEALTH|SAVINGS?|AUTO-?SAVE|AIRTIME|DATA\s*SUB|CASHBACK|REWARD/;

  // Banks / wallets we can spot in a description: [label, regex source].
  // Ambiguous words (sterling, fidelity, union...) need "bank" after them
  // so a person's name isn't mistaken for a bank.
  const BANKS = [
    ['OPay',        'o-?pay'],
    ['PalmPay',     'palm\\s?pay'],
    ['Moniepoint',  'monie\\s?point'],
    ['Kuda',        '\\bkuda\\b'],
    ['GTBank',      'gt\\s?bank|\\bgtb\\b|guaranty\\s+trust'],
    ['Access',      'access\\s*bank'],
    ['Zenith',      'zenith'],
    ['UBA',         '\\buba\\b|united\\s+bank\\s+for\\s+africa'],
    ['First Bank',  'first\\s?bank'],
    ['FCMB',        '\\bfcmb\\b|first\\s+city\\s+monument'],
    ['Sterling',    'sterling\\s*bank'],
    ['Wema',        '\\bwema\\b'],
    ['Fidelity',    'fidelity\\s*bank'],
    ['Ecobank',     'eco\\s?bank'],
    ['Union Bank',  'union\\s+bank'],
    ['Polaris',     'polaris'],
    ['Stanbic',     'stanbic'],
    ['Keystone',    'keystone\\s*bank'],
    ['Providus',    'providus'],
    ['Unity',       'unity\\s+bank'],
    ['Jaiz',        'jaiz'],
    ['VFD',         '\\bvfd\\b'],
    ['9PSB',        '\\b9\\s?psb\\b'],
  ].map(([label, src]) => ({
    label,
    re:  new RegExp(src, 'i'),
    reG: new RegExp(src, 'gi'),
  }));

  function detectBank(desc) {
    return BANKS.find(b => b.re.test(desc)) || null;
  }

  // Direction config
  const DIRS = {
    out: {
      category: 'Transfers Out',
      amount:   tx => tx.debit,
      pattern:  /(?:transfer|trf)\s+to\s+(.+)/i,
      tab:      'Sent to',
      empty:    'No named recipients found in this account.',
    },
    in: {
      category: 'Transfers In',
      amount:   tx => tx.credit,
      pattern:  /(?:(?:transfer|trf)\s+from|received\s+from)\s+(.+)/i,
      tab:      'Received from',
      empty:    'No named senders found in this account.',
    },
  };

  const NAME_SPLIT = /\s*[|\/:]\s*|\s+-\s+|\s{2,}|\s+(?:ref|reference|session|nip)\b/i;

  // Pull a counterparty name out of a transaction description
  function extractName(desc, dir) {
    let name = null;

    // Moniepoint/MFDS style: ...#/PERSON NAME:0801234567/#...
    let m = desc.match(/#\/([^:\/#]+?)\s*:\s*\d{6,}/);
    if (m) name = m[1];

    // OPay style: "Transfer to/from NAME | ..."
    if (!name) {
      m = desc.match(DIRS[dir].pattern);
      if (m) name = m[1].split(NAME_SPLIT)[0];
    }
    if (!name) return null;

    name = name.toUpperCase()
      .replace(/\d{4,}/g, ' ')          // account numbers / refs
      .replace(/[^A-Z&' .-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (name.length < 2 || NOISE.test(name)) return null;
    return name;
  }

  function aggregate(transactions, dir) {
    const cfg = DIRS[dir];
    const map = new Map();
    let unmatched = 0;

    for (const tx of transactions) {
      const amt = cfg.amount(tx);
      if (tx.category !== cfg.category || !(amt > 0)) continue;

      let name = extractName(tx.description, dir);
      if (!name) { unmatched++; continue; }

      // Bank spotted anywhere in the line; strip it if it leaked into the name
      const bank = detectBank(tx.description);
      if (bank) {
        name = name.replace(bank.reG, ' ').replace(/\s+/g, ' ').trim();
        if (name.length < 2) { unmatched++; continue; }
      }

      // "DOE JOHN" and "JOHN DOE" merge into one person
      const key = name.split(' ').sort().join(' ');
      let r = map.get(key);
      if (!r) { r = { name, total: 0, count: 0, amounts: [], banks: {} }; map.set(key, r); }
      r.total += amt;
      r.count++;
      r.amounts.push(amt);
      if (bank) r.banks[bank.label] = (r.banks[bank.label] || 0) + 1;
    }
    return { list: [...map.values()], unmatched };
  }

  // Most-used bank first; "+N" if the person used several
  function bankInfo(r) {
    const e = Object.entries(r.banks).sort((a, b) => b[1] - a[1]);
    if (!e.length) return null;
    return {
      text:  e[0][0] + (e.length > 1 ? ' +' + (e.length - 1) : ''),
      title: e.map(([b, n]) => b + ' (' + n + '×)').join(', '),
    };
  }

  // ── Statement period (from transaction dates) ───────────────────────────
  function periodInfo(transactions) {
    const dates = transactions.map(t => t.date).filter(Boolean).sort();
    if (!dates.length) return null;
    const first = dates[0];
    const last  = dates[dates.length - 1];
    const days  = Math.round((Date.parse(last) - Date.parse(first)) / 86400000) + 1;
    if (!(days > 0)) return null;
    const months   = days / 30.44;
    const useMonth = months >= 1;
    return {
      first, last, days, months, useMonth,
      periods: useMonth ? months : Math.max(days / 7, 1),
      short:   useMonth ? 'mo' : 'wk',
    };
  }

  function fmtDate(iso) {
    return new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
    });
  }

  function rangeLabel(p) {
    if (!p) return '';
    const span = p.useMonth
      ? 'about ' + p.months.toFixed(1) + ' months'
      : p.days + ' day' + (p.days !== 1 ? 's' : '');
    return fmtDate(p.first) + ' – ' + fmtDate(p.last) + ' · ' + span;
  }

  function rateCount(n, periods) {
    const v = n / periods;
    if (v < 1) return '<1';
    if (v < 10) return v.toFixed(1).replace(/\.0$/, '');
    return String(Math.round(v));
  }

  function rateAmount(total, periods) {
    return Math.round(total / periods).toLocaleString('en-NG');
  }

  const store = {};
  let counter = 0;

  function listHTML(id, dir, mode) {
    const data   = store[id][dir];
    const period = store[id].period;
    const { list, unmatched } = data;

    if (list.length === 0) {
      return '<p class="tr-empty">' + DIRS[dir].empty + '</p>';
    }

    const sorted = [...list]
      .sort((a, b) => mode === 'count'
        ? (b.count - a.count || b.total - a.total)
        : (b.total - a.total || b.count - a.count))
      .slice(0, 5);

    const max = mode === 'count' ? sorted[0].count : sorted[0].total;

    const rows = sorted.map((r, i) => {
      const pct  = ((mode === 'count' ? r.count : r.total) / max) * 100;
      const bank = bankInfo(r);
      const bankChip = bank
        ? ` <span class="tr-bank" title="${esc(bank.title)}">${esc(bank.text)}</span>`
        : '';
      const sub = period
        ? `<div class="tr-sub">≈ ${rateCount(r.count, period.periods)}/${period.short} · ≈ ₦${rateAmount(r.total, period.periods)}/${period.short}</div>`
        : '';
      return `
        <div class="tr-row">
          <div class="tr-row-top">
            <span class="tr-rank">${i + 1}</span>
            <span class="tr-name">${esc(r.name)}${bankChip}</span>
            <span class="tr-meta">${r.count}× · <strong>₦${window.txFmt(r.total)}</strong></span>
          </div>
          ${sub}
          <div class="tr-bar-track"><div class="tr-bar-fill" style="width:${pct.toFixed(1)}%"></div></div>
          <div class="tr-items">
            ${r.amounts.map(a => `<span class="tr-chip">₦${window.txFmt(a)}</span>`).join('')}
          </div>
        </div>`;
    }).join('');

    const note = unmatched > 0
      ? `<p class="tr-note">${unmatched} transfer${unmatched !== 1 ? 's' : ''} had no readable name and ${unmatched !== 1 ? 'are' : 'is'} not ranked.</p>`
      : '';

    return rows + note;
  }

  // Called from category-breakdown.js, once per account
  window.topRecipientsHTML = function (account) {
    if (!account || !account.transactions) return '';

    const out = aggregate(account.transactions, 'out');
    const inn = aggregate(account.transactions, 'in');
    if (out.list.length === 0 && inn.list.length === 0) return '';

    const id = 'tr' + (++counter);
    const period = periodInfo(account.transactions);
    store[id] = { out, in: inn, period };

    const dir = out.list.length ? 'out' : 'in';
    const range = rangeLabel(period);

    return `
      <div class="tr-block" data-id="${id}" data-dir="${dir}" data-mode="amount">
        <div class="tr-head">
          <span class="tr-tabs">
            <button class="tr-tab ${dir === 'out' ? 'tr-active' : ''}" data-dir="out" ${out.list.length ? '' : 'disabled'}>${DIRS.out.tab}</button>
            <button class="tr-tab ${dir === 'in' ? 'tr-active' : ''}" data-dir="in" ${inn.list.length ? '' : 'disabled'}>${DIRS.in.tab}</button>
          </span>
          <span class="tr-toggles">
            <button class="tr-toggle tr-active" data-mode="amount">Amount</button>
            <button class="tr-toggle" data-mode="count">Count</button>
          </span>
        </div>
        ${range ? `<p class="tr-range">${range}</p>` : ''}
        <div class="tr-list">${listHTML(id, dir, 'amount')}</div>
      </div>`;
  };

  function refresh(block) {
    block.querySelector('.tr-list').innerHTML =
      listHTML(block.dataset.id, block.dataset.dir, block.dataset.mode);
  }

  // One delegated handler for tabs, toggles and tap-to-expand
  document.addEventListener('click', e => {
    const tab = e.target.closest('.tr-tab');
    if (tab) {
      if (tab.disabled) return;
      const block = tab.closest('.tr-block');
      block.dataset.dir = tab.dataset.dir;
      block.querySelectorAll('.tr-tab').forEach(b =>
        b.classList.toggle('tr-active', b === tab));
      refresh(block);
      return;
    }
    const toggle = e.target.closest('.tr-toggle');
    if (toggle) {
      const block = toggle.closest('.tr-block');
      block.dataset.mode = toggle.dataset.mode;
      block.querySelectorAll('.tr-toggle').forEach(b =>
        b.classList.toggle('tr-active', b === toggle));
      refresh(block);
      return;
    }
    const row = e.target.closest('.tr-row');
    if (row) row.classList.toggle('tr-open');
  });

  // Styles (card has its own dark background so it reads on any page theme)
  if (!document.getElementById('tr-styles')) {
    const s = document.createElement('style');
    s.id = 'tr-styles';
    s.textContent = `
      .tr-block { --tr-accent:#EF4444; --tr-soft:rgba(239,68,68,0.25); --tr-text:#F87171; --tr-chip:rgba(239,68,68,0.15);
                  margin:0 0 16px; padding:12px; background:#1E293B; border-radius:10px; border-left:3px solid var(--tr-accent); }
      .tr-block[data-dir="in"] { --tr-accent:#22C55E; --tr-soft:rgba(34,197,94,0.25); --tr-text:#4ADE80; --tr-chip:rgba(34,197,94,0.15); }
      .tr-head { display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; }
      .tr-tabs, .tr-toggles { display:flex; gap:4px; }
      .tr-tab { background:none; border:none; border-bottom:2px solid transparent; color:#94A3B8; font-size:0.85rem; font-weight:700; padding:2px 6px 4px 0; margin-right:8px; cursor:pointer; }
      .tr-tab.tr-active { color:#E2E8F0; border-bottom-color:var(--tr-accent); }
      .tr-tab:disabled { opacity:0.35; cursor:default; }
      .tr-toggle { background:rgba(255,255,255,0.08); color:#CBD5E1; border:none; border-radius:6px; padding:4px 10px; font-size:0.72rem; cursor:pointer; }
      .tr-toggle.tr-active { background:var(--tr-accent); color:#fff; }
      .tr-range { font-size:0.7rem; color:#94A3B8; margin:8px 0 4px; }
      .tr-list { margin-top:6px; }
      .tr-row { padding:8px 0; cursor:pointer; border-top:1px solid rgba(255,255,255,0.06); }
      .tr-row:first-child { border-top:none; }
      .tr-row-top { display:flex; align-items:center; gap:8px; }
      .tr-rank { width:18px; height:18px; border-radius:50%; background:var(--tr-soft); color:var(--tr-text); font-size:0.68rem; font-weight:700; display:flex; align-items:center; justify-content:center; flex-shrink:0; }
      .tr-name { flex:1; font-size:0.82rem; font-weight:600; color:#E2E8F0; word-break:break-word; }
      .tr-bank { display:inline-block; margin-left:6px; padding:1px 6px; border-radius:4px; font-size:0.62rem; font-weight:600; color:#C7D2FE; background:rgba(99,102,241,0.3); vertical-align:middle; white-space:nowrap; }
      .tr-meta { font-size:0.72rem; color:#94A3B8; white-space:nowrap; }
      .tr-meta strong { color:var(--tr-text); }
      .tr-sub { font-size:0.66rem; color:#64748B; margin:3px 0 0 26px; }
      .tr-bar-track { height:4px; background:rgba(255,255,255,0.08); border-radius:2px; margin-top:6px; overflow:hidden; }
      .tr-bar-fill { height:100%; background:var(--tr-accent); border-radius:2px; }
      .tr-items { display:none; flex-wrap:wrap; gap:4px; margin-top:8px; }
      .tr-open .tr-items { display:flex; }
      .tr-chip { font-size:0.68rem; color:var(--tr-text); background:var(--tr-chip); border-radius:4px; padding:2px 6px; }
      .tr-note, .tr-empty { font-size:0.7rem; color:#94A3B8; margin:8px 0 0; }
    `;
    document.head.appendChild(s);
  }
})();
