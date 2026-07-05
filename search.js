pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

// ── Keywords grouped by category ──────────────────────────────────────────
const KEYWORDS = {
  income: ['income'],
  credit: ['credit'],
  expense: ['debit', 'outcome'],
};

// ── Stored results (exposed on window so category-breakdown.js can read) ──
window.financialTotals = { income: null, credit: null, expense: null };
let financialTotals = window.financialTotals;
let financialData   = { income: [], credit: [], expense: [] };

// ── Extract number ────────────────────────────────────────────────────────
function extractNumber(snippet, keyword) {
  const totalPattern = new RegExp('total\\s+' + keyword + 's?\\s+([\\d,]+\\.?\\d*)', 'i');
  const totalMatch = snippet.match(totalPattern);
  if (totalMatch) {
    const num = parseFloat(totalMatch[1].replace(/,/g, ''));
    if (!isNaN(num)) return num;
  }

  const directPattern = new RegExp(keyword + 's?\\s+([\\d,]+\\.\\d{2})', 'i');
  const directMatch = snippet.match(directPattern);
  if (directMatch) {
    const num = parseFloat(directMatch[1].replace(/,/g, ''));
    if (!isNaN(num)) return num;
  }

  // ── Fallback: only look at text AFTER the keyword, not the whole snippet ──
  const keyIdx     = snippet.toLowerCase().indexOf(keyword.toLowerCase());
  const searchFrom = keyIdx >= 0 ? keyIdx + keyword.length : 0;
  const afterKeyword = snippet.slice(searchFrom);

  const found = afterKeyword.match(/\d{1,3}(?:,\d{3})*\.\d{2}/g);
  if (!found) return null;
  const numbers = found.map(n => parseFloat(n.replace(/,/g, ''))).filter(n => !isNaN(n));
  return numbers.length ? numbers[0] : null;
}

function formatAmount(amount) {
  if (amount === null || amount === undefined) return null;
  return amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// ── Category helpers ──────────────────────────────────────────────────────
function getCategoryAmount(summary, name) {
  const cat = summary.find(c => c.name === name);
  if (!cat) return 0;
  const trueTotalOut   = window.financialTotals?.expense?.amount;
  const parsedTotalOut = summary.reduce((s, c) => s + c.totalDebit, 0);
  const scaleOut       = (trueTotalOut && parsedTotalOut > 0) ? trueTotalOut / parsedTotalOut : 1;
  return cat.totalDebit * scaleOut;
}

function getCategoryIncome(summary, name) {
  const cat = summary.find(c => c.name === name);
  if (!cat) return 0;
  const trueTotalIn   = window.financialTotals?.credit?.amount;
  const parsedTotalIn = summary.reduce((s, c) => s + c.totalCredit, 0);
  const scaleIn       = (trueTotalIn && parsedTotalIn > 0) ? trueTotalIn / parsedTotalIn : 1;
  return cat.totalCredit * scaleIn;
}

// ── Tooltip helpers ───────────────────────────────────────────────────────
function showCircleTooltip(e, label, amount) {
  let tip = document.getElementById('circleTooltip');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'circleTooltip';
    document.body.appendChild(tip);
  }
  const fmt = amount?.toLocaleString('en-NG', { minimumFractionDigits: 2 }) ?? '--';
  tip.textContent = `${label}: ₦${fmt}`;
  tip.style.cssText = `
    position:fixed;
    background:#1e293b;
    color:#fff;
    padding:8px 14px;
    border-radius:8px;
    font-size:0.85rem;
    font-weight:600;
    pointer-events:none;
    z-index:9999;
    top:${e.clientY - 48}px;
    left:${e.clientX}px;
    transform:translateX(-50%);
    box-shadow:0 4px 12px rgba(0,0,0,0.3);
  `;
}

function hideCircleTooltip() {
  const tip = document.getElementById('circleTooltip');
  if (tip) tip.remove();
}

// ── Core PDF processor (reused for normal + password unlock) ──────────────
async function processPDF(arrayBuffer, statusEl, summaryEl, resultsEl, password = null) {
  // Reset outer variables directly so displayResults can read them
  financialTotals = { income: null, credit: null, expense: null };
  window.financialTotals = financialTotals;
  financialData   = { income: [], credit: [], expense: [] };

  const loadOptions = { data: arrayBuffer };
  if (password) loadOptions.password = password;

  const pdf = await pdfjsLib.getDocument(loadOptions).promise;
  const rawPageTexts = [];

  for (let i = 1; i <= pdf.numPages; i++) {
    const page     = await pdf.getPage(i);
    const content  = await page.getTextContent();
    const pageText  = content.items.map(item => item.str).join(' ');
    const lowerText = pageText.toLowerCase();

    rawPageTexts.push(pageText);

    for (const [category, keywords] of Object.entries(KEYWORDS)) {
      for (const keyword of keywords) {
        let idx = lowerText.indexOf(keyword);
        while (idx !== -1) {
          const start   = Math.max(0, idx - 150);
          const end     = Math.min(pageText.length, idx + keyword.length + 150);
          const snippet = pageText.slice(start, end).trim();
          const amount  = extractNumber(snippet, keyword);
          const match   = { keyword, page: i, snippet, amount };
          if (snippet.toLowerCase().includes('total')) {
            if (!financialTotals[category]) financialTotals[category] = match;
          } else {
            financialData[category].push(match);
          }
          idx = lowerText.indexOf(keyword, idx + 1);
        }
      }
    }
  }

  renderCategoryBreakdown(rawPageTexts);

  const fullText    = rawPageTexts.join('\n');
  const { summary, accounts } = window.categoriseStatement(fullText);

  const airtimeAmount = getCategoryAmount(summary, 'Airtime & Data');
  const transfersOut  = getCategoryAmount(summary, 'Transfers Out');
  const transfersIn   = getCategoryIncome(summary, 'Transfers In');
  const savings       = getCategoryAmount(summary, 'Savings / Investment');
  const fees          = getCategoryAmount(summary, 'Fees & Charges');

  window.categoryAmounts = { airtimeAmount, transfersOut, transfersIn, savings, fees };
// ── ADD THIS to scanner.js, right after the existing line:
//      window.categoryAmounts = { airtimeAmount, transfersOut, transfersIn, savings, fees };
//
// This exposes each account's OWN category amounts separately, scaled
// against that account's OWN printed totals (no longer borrowing the
// global window.financialTotals, which only ever reflected whichever
// account happened to be found first in the document).

function scaledCategoryAmount(summary, accountTotalDebit, accountTotalCredit, name) {
  const cat = summary.find(c => c.name === name);
  if (!cat) return { debit: 0, credit: 0 };

  const parsedOut = summary.reduce((s, c) => s + c.totalDebit,  0);
  const parsedIn  = summary.reduce((s, c) => s + c.totalCredit, 0);

  const scaleOut = (accountTotalDebit  && parsedOut > 0) ? accountTotalDebit  / parsedOut : 1;
  const scaleIn  = (accountTotalCredit && parsedIn  > 0) ? accountTotalCredit / parsedIn  : 1;

  return { debit: cat.totalDebit * scaleOut, credit: cat.totalCredit * scaleIn };
}

window.accountsBreakdown = (accounts || []).map(acc => {
  const airtime   = scaledCategoryAmount(acc.summary, acc.totalDebit, acc.totalCredit, 'Airtime & Data');
  const transOut  = scaledCategoryAmount(acc.summary, acc.totalDebit, acc.totalCredit, 'Transfers Out');
  const transIn   = scaledCategoryAmount(acc.summary, acc.totalDebit, acc.totalCredit, 'Transfers In');
  const savingsC  = scaledCategoryAmount(acc.summary, acc.totalDebit, acc.totalCredit, 'Savings / Investment');
  const feesC     = scaledCategoryAmount(acc.summary, acc.totalDebit, acc.totalCredit, 'Fees & Charges');

  return {
    name:          acc.name,
    totalCredit:   acc.totalCredit,
    totalDebit:    acc.totalDebit,
    airtimeAmount: airtime.debit,
    transfersOut:  transOut.debit,
    transfersIn:   transIn.credit,
    savings:       savingsC.debit,
    fees:          feesC.debit,
  };
});



  const totalIn  = financialTotals.credit?.amount;
  const totalOut = financialTotals.expense?.amount;

  if (totalIn != null && totalOut != null && totalIn > 0) {
    const O  = totalOut;
    const B  = ((totalIn - totalOut) / totalIn) * 10;
    const S  = savings       / O;
    const A  = airtimeAmount / O;
    const T  = transfersOut  / O;
    const Rs = S > 0.30 ? 0.50 : S >= 0.15 ? 0.25 : 0;
    const Pa = A > 0.60 ? -0.25 : 0;
    const Rt = T > 0.35 ? -0.10 : T < 0.15 ? 0.10 : 0;
    const G  = Math.min(10, Math.max(0, B + Rs + Pa + Rt));

    score.textContent     = G.toFixed(1);
    window.scoreBreakdown = { B, Rs, Pa, Rt, G };

    const circle     = document.querySelector('#circle');
    const outcomeDeg = Math.min((totalOut / totalIn) * 180, 180);
    const greyStart  = 180 + outcomeDeg;
    window.lastGreyStart = greyStart;
    applyScoreColor(greyStart, circle);
  }

  displayResults(statusEl, summaryEl, resultsEl);
  if (window.showBudgetFloat) window.showBudgetFloat();
}

// ── Main scan function ────────────────────────────────────────────────────
async function searchPDF() {
  const file      = document.getElementById('pdfInput').files[0];
  const statusEl  = document.getElementById('status');
  const summaryEl = document.getElementById('summary');
  const resultsEl = document.getElementById('results');

  resultsEl.innerHTML = '';
  summaryEl.innerHTML = '';

  if (!file) return;

  document.getElementById('uploadLabel').textContent = `📄 ${file.name}`;
  statusEl.textContent = 'Scanning PDF...';
  statusEl.className   = 'status info';

  try {
    const arrayBuffer = await file.arrayBuffer();
    await processPDF(arrayBuffer, statusEl, summaryEl, resultsEl);

  } catch (err) {
    if (err.name === 'PasswordException') {
      const password = prompt('🔒 This PDF is password protected. Enter the password:');
      if (!password) {
        statusEl.textContent = '🔒 Password required to read this PDF.';
        statusEl.className   = 'status error';
        return;
      }
      try {
        const arrayBuffer = await file.arrayBuffer();
        await processPDF(arrayBuffer, statusEl, summaryEl, resultsEl, password);
      } catch (err2) {
        statusEl.textContent = err2.name === 'PasswordException'
          ? '🔒 Wrong password. Please try again.'
          : 'Could not read this PDF. Make sure it is a valid file.';
        statusEl.className = 'status error';
        console.error(err2);
      }
    } else {
      statusEl.textContent = 'Could not read this PDF. Make sure it is a valid file.';
      statusEl.className   = 'status error';
      console.error(err);
    }
  }
}

// ── Highlight ─────────────────────────────────────────────────────────────
function highlight(snippet, keyword) {
  return snippet.replace(new RegExp(keyword, 'gi'), m => `<mark>${m}</mark>`);
}

// ── Display results ───────────────────────────────────────────────────────
function displayResults(statusEl, summaryEl, resultsEl) {
  const totalMatches =
    Object.values(financialData).reduce((s, a) => s + a.length, 0) +
    Object.values(financialTotals).filter(Boolean).length;

  if (totalMatches === 0) {
    statusEl.textContent = 'No financial keywords found in this PDF.';
    statusEl.className   = 'status error';
    return;
  }

  statusEl.textContent = 'Scan complete.';
  statusEl.className   = 'status success';

  const summaryCards = Object.entries(financialTotals)
    .filter(([, t]) => t && t.amount !== null)
    .map(([cat, t]) => `
      <div class="summary-card">
        <span class="summary-label">${cat}</span>
        <div class="summary-amount">${formatAmount(t.amount)}</div>
      </div>
    `).join('');

  if (summaryCards) {
    const sb = window.scoreBreakdown;
    const totalIsGold = sb && sb.G >= 9;
    const scoreRow = sb ? `
      <div class="score-breakdown-row">
        <span class="sb-item">Base <strong>${sb.B.toFixed(2)}</strong></span>
        <span class="sb-sep">+</span>
        <span class="sb-item">Savings bonus <strong class="${sb.Rs > 0 ? 'sb-pos' : 'sb-zero'}">${sb.Rs >= 0 ? '+' : ''}${sb.Rs.toFixed(2)}</strong></span>
        <span class="sb-sep">+</span>
        <span class="sb-item">Airtime penalty <strong class="${sb.Pa < 0 ? 'sb-neg' : 'sb-zero'}">${sb.Pa.toFixed(2)}</strong></span>
        <span class="sb-sep">+</span>
        <span class="sb-item">Transfer adjust <strong class="${sb.Rt > 0 ? 'sb-pos' : sb.Rt < 0 ? 'sb-neg' : 'sb-zero'}">${sb.Rt >= 0 ? '+' : ''}${sb.Rt.toFixed(2)}</strong></span>
        <span class="sb-arrow">→</span>
        <span class="sb-item sb-total">Score <strong class="${totalIsGold ? 'score-gold' : ''}">${sb.G.toFixed(1)}</strong></span>
      </div>` : '';
    summaryEl.innerHTML = `<div class="summary-row">${summaryCards}</div>`;
    const sbContainer = document.getElementById('scoreBreakdownRow');
    if (sbContainer && scoreRow) sbContainer.innerHTML = scoreRow;
  }

  for (const category of Object.keys(KEYWORDS)) {
    const total  = financialTotals[category];
    const others = financialData[category];
    if (!total && others.length === 0) continue;

    const section = document.createElement('div');
    section.className = 'category-section';
    section.innerHTML = `<h2 class="category-title">${category}</h2>`;

    if (total) {
      const formatted = formatAmount(total.amount);
      section.innerHTML += `
        <div class="match-card total-card">
          <div class="card-header">
            <span class="page-label">Page ${total.page} · <em>${total.keyword}</em></span>
            <span class="total-badge">TOTAL</span>
          </div>
          ${formatted !== null
            ? `<div class="amount-display">${formatted}</div>`
            : `<p class="no-amount">No number detected near this line</p>`}
          <p class="snippet-text">...${highlight(total.snippet, total.keyword)}...</p>
        </div>`;
    } else {
      section.innerHTML += `<p class="no-total">No total line found for <strong>${category}</strong>.</p>`;
    }

    if (others.length > 0) {
      section.innerHTML += `<p class="sub-label">Other matches (${others.length})</p>`;
      others.forEach(({ keyword, page, snippet, amount }) => {
        const formatted = formatAmount(amount);
        section.innerHTML += `
          <div class="match-card">
            <div class="card-header">
              <span class="page-label">Page ${page} · <em>${keyword}</em></span>
            </div>
            ${formatted ? `<div class="amount-display small">${formatted}</div>` : ''}
            <p class="snippet-text">...${highlight(snippet, keyword)}...</p>
          </div>`;
      });
    }

    resultsEl.appendChild(section);
  }
}

// ── Score breakdown + gold shimmer styles ─────────────────────────────────
(function() {
  if (document.getElementById('sb-styles')) return;
  const s = document.createElement('style');
  s.id = 'sb-styles';
  s.textContent = `
    .score-breakdown-row {
      display:flex; align-items:center; flex-wrap:wrap;
      gap:6px; margin-top:10px; padding:8px 12px;
      background:rgba(255,255,255,0.04); border-radius:8px;
      font-size:0.78rem; color:#94A3B8;
    }
    .sb-item { display:flex; align-items:center; gap:4px; }
    .sb-item strong { font-size:0.85rem; color:#E2E8F0; }
    .sb-pos  { color:#22C55E !important; }
    .sb-neg  { color:#EF4444 !important; }
    .sb-zero { color:#64748B !important; }
    .sb-sep  { color:#334155; }
    .sb-arrow { color:#475569; font-size:1rem; }
    .sb-total strong { font-size:1rem; color:#E0B840 !important; }

    /* ── Sparkling 3D gold text, used on the main score + top breakdown total ── */
    #saved.score-gold, .score-gold {
      background: linear-gradient(180deg, #fff6d5 0%, #f6d365 35%, #d4a017 60%, #8a5a00 100%) !important;
      -webkit-background-clip: text !important;
      background-clip: text !important;
      -webkit-text-fill-color: transparent !important;
      color: transparent !important;
      text-shadow:
        0 1px 0 #ffe9a8,
        0 2px 0 #e8c358,
        0 3px 0 #c9a039,
        0 4px 1px rgba(0,0,0,.35),
        0 0 18px rgba(255, 215, 100, 0.45);
      animation: score-shimmer 3.5s ease-in-out infinite;
    }
    @keyframes score-shimmer {
      0%, 100% { filter: drop-shadow(0 0 4px rgba(255,215,0,0.3)) brightness(1); }
      50%      { filter: drop-shadow(0 0 12px rgba(255,225,140,0.55)) brightness(1.12); }
    }

    /* ── 3D red text, mirrors .score-gold for low scores ── */
    #saved.score-red, .score-red {
      background: linear-gradient(180deg, #ffffff 0%, #ff3b3b 30%, #ff0000 55%, #8a0000 100%) !important;
      -webkit-background-clip: text !important;
      background-clip: text !important;
      -webkit-text-fill-color: transparent !important;
      color: transparent !important;
      text-shadow:
        0 1px 0 #ff9a9a,
        0 2px 0 #ff4d4d,
        0 3px 0 #cc0000,
        0 4px 1px rgba(0,0,0,.4),
        0 0 10px rgba(255,0,0,0.9),
        0 0 26px rgba(255,0,0,0.75),
        0 0 45px rgba(255,0,0,0.5);
      animation: score-shimmer-red 1.2s ease-in-out infinite;
    }
    @keyframes score-shimmer-red {
      0%, 100% { filter: drop-shadow(0 0 8px rgba(255,0,0,0.55)) brightness(1); }
      50%      { filter: drop-shadow(0 0 26px rgba(255,40,40,0.95)) brightness(1.25); }
    }

    /* ── 3D circle glow, layered on top of the existing conic-gradient background ── */
    #circle {
      transition: box-shadow 0.4s ease, filter 0.4s ease;
    }
    .circle-glow-gold {
      box-shadow:
        inset 0 3px 6px rgba(255,255,255,0.35),
        inset 0 -6px 10px rgba(120,80,0,0.45),
        0 0 0 2px rgba(224,184,64,0.5),
        0 6px 16px rgba(0,0,0,0.45);
      animation: circle-glow-gold 3s ease-in-out infinite;
    }
    @keyframes circle-glow-gold {
      0%, 100% { filter: drop-shadow(0 0 6px rgba(255,215,0,0.35)) brightness(1); }
      50%      { filter: drop-shadow(0 0 18px rgba(255,225,140,0.6)) brightness(1.12); }
    }
    .circle-glow-green {
      box-shadow:
        inset 0 3px 6px rgba(200,255,200,0.35),
        inset 0 -6px 10px rgba(0,60,0,0.45),
        0 0 0 2px rgba(57,255,20,0.5),
        0 6px 16px rgba(0,0,0,0.45);
      animation: circle-glow-green 3s ease-in-out infinite;
    }
    @keyframes circle-glow-green {
      0%, 100% { filter: drop-shadow(0 0 6px rgba(57,255,20,0.3)) brightness(1); }
      50%      { filter: drop-shadow(0 0 18px rgba(120,255,120,0.55)) brightness(1.1); }
    }
    .circle-glow-red {
      box-shadow:
        inset 0 3px 6px rgba(255,200,200,0.3),
        inset 0 -6px 10px rgba(60,0,0,0.45),
        0 0 0 2px rgba(255,0,0,0.7),
        0 6px 16px rgba(0,0,0,0.45);
      animation: circle-glow-red 1s ease-in-out infinite;
    }
    @keyframes circle-glow-red {
      0%, 100% { filter: drop-shadow(0 0 8px rgba(255,0,0,0.45)) brightness(1); }
      50%      { filter: drop-shadow(0 0 30px rgba(255,20,20,0.9)) brightness(1.2); }
    }
  `;
  document.head.appendChild(s);
})();

// ── Init ──────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  const pdfInput = document.getElementById('pdfInput');
  if (pdfInput) pdfInput.addEventListener('change', searchPDF);

  // ── Circle: single tap = tooltip, double tap = open breakdown ──────────
  const circle = document.querySelector('#circle');
  let tapTimer  = null;

  circle.addEventListener('click', (e) => {
    if (tapTimer) {
      // Double tap
      clearTimeout(tapTimer);
      tapTimer = null;
      hideCircleTooltip();
      const scoreV = score.textContent.trim();
      if (!scoreV || scoreV === '-' || scoreV === '') return;
      budgetBreakdownCss.classList.toggle('open');
      categoryBreakdown.classList.toggle('hidden');
      results.classList.toggle('hidden');
    } else {
      // First tap — wait to confirm single
      tapTimer = setTimeout(() => {
        tapTimer = null;
        const rect = circle.getBoundingClientRect();
        const cx   = rect.left + rect.width  / 2;
        const cy   = rect.top  + rect.height / 2;
        let angle  = Math.atan2(e.clientY - cy, e.clientX - cx) * (180 / Math.PI);
        angle      = (angle + 90 + 360) % 360;
        const greyStart = window.lastGreyStart ?? 360;
        if (angle < 180) {
          showCircleTooltip(e, '💚 Total In', window.financialTotals?.credit?.amount);
        } else if (angle < greyStart) {
          showCircleTooltip(e, '🔴 Total Out', window.financialTotals?.expense?.amount);
        } else {
          hideCircleTooltip();
        }
      }, 250);
    }
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#circle')) hideCircleTooltip();
  });
});

const budgetBreakdownCss = document.querySelector('#breakdown');
const score              = document.getElementById('saved');
const results            = document.querySelector('#results');
const categoryBreakdown  = document.querySelector('#categoryBreakdown');

function applyScoreColor(greyStart, circle) {
  const text   = document.querySelector('#saved');
  const scoreV = parseFloat(text.textContent.trim());

  if (!text || isNaN(scoreV)) { text.style.color = 'white'; return; }

  text.classList.remove('score-gold', 'score-red');
  circle.classList.remove('circle-glow-gold', 'circle-glow-green', 'circle-glow-red');

  if (scoreV >= 9) {
    text.style.color = '';               // let .score-gold control the color/gradient
    text.classList.add('score-gold');
    circle.classList.add('circle-glow-gold');
    circle.style.background = `conic-gradient(#39FF14 0deg 180deg, #E0B840 180deg ${greyStart}deg, #C4BCB0 ${greyStart}deg 360deg)`;
  } else if (scoreV >= 6) {
    text.style.color = 'green';
    circle.classList.add('circle-glow-green');
    circle.style.background = `conic-gradient(#39FF14 0deg 180deg, #39FF14 180deg ${greyStart}deg, #C4BCB0 ${greyStart}deg 360deg)`;
  } else {
    text.style.color = '';               // let .score-red control the color/gradient
    text.classList.add('score-red');
    circle.classList.add('circle-glow-red');
    circle.style.background = `conic-gradient(#39FF14 0deg 180deg, #FF0000 180deg ${greyStart}deg, #C4BCB0 ${greyStart}deg 360deg)`;
  }
}
