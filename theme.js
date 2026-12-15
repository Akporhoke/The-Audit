// theme.js — load AFTER search.js.
//
// 1) Replaces applyScoreColor() from scanner.js (no edit to that file needed).
//    Ring: green half = money in, red slice = money out, track = what's left.
//    Colours are CSS variables, so light/dark follows the device automatically.
//    Score bands: 6+ good, 3–6 middling, 1–3 low, below 1 critical (pulses).
window.applyScoreColor = function (greyStart, circle) {
  const text   = document.querySelector('#saved');
  const scoreV = parseFloat(text.textContent.trim());

  ['score-gold', 'score-red', 's-good', 's-mid', 's-low', 's-critical']
    .forEach(c => text.classList.remove(c));
  circle.classList.remove('circle-glow-gold', 'circle-glow-green', 'circle-glow-red', 'pulse');
  text.style.color = '';

  if (isNaN(scoreV)) return;

  text.classList.add(
    scoreV < 1 ? 's-critical' : scoreV < 3 ? 's-low' : scoreV < 6 ? 's-mid' : 's-good'
  );
  if (scoreV < 1) circle.classList.add('pulse');

  circle.style.background =
    `conic-gradient(var(--ring-in) 0deg 180deg, var(--ring-out) 180deg ${greyStart}deg, var(--ring-track) ${greyStart}deg 360deg)`;
};

// 2) Quiz/panel tidy-up: flat dots for 🟢🟡🔴 answers, other emoji removed.
(function tidyBudgetUi() {
  const DOT = { '🟢': 'var(--in)', '🟡': 'var(--gold)', '🔴': 'var(--out)' };
  const EMOJI_TEST = /\p{Extended_Pictographic}/u;
  const EMOJI_ALL  = /[\p{Extended_Pictographic}\uFE0F\u200D]+\s*/gu;
  const TEXT_TARGETS =
    '.bp-header > span:first-child, .plan-suggest-chip, .plan-skip, ' +
    '.plan-block strong, .plan-block-light strong';

  function run() {
    document.querySelectorAll('.plan-quiz-emoji').forEach(el => {
      if (el.dataset.flat) return;
      el.dataset.flat = '1';
      const colour = DOT[el.textContent.trim()];
      el.textContent = '';
      if (colour) {
        el.style.cssText =
          'display:inline-block;flex:none;width:9px;height:9px;border-radius:50%;margin:0 6px;background:' + colour;
      } else {
        el.style.display = 'none';
      }
    });
    document.querySelectorAll(TEXT_TARGETS).forEach(el => {
      if (el.children.length === 0 && EMOJI_TEST.test(el.textContent)) {
        el.textContent = el.textContent.replace(EMOJI_ALL, '').trim();
      }
    });
  }
  new MutationObserver(run).observe(document.body, { childList: true, subtree: true });
})();
