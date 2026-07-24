(function () {
  const STRENGTH_LEVELS = [
    { max: 2, text: '매우 약함', className: 'is-weak' },
    { max: 4, text: '약함', className: 'is-fair' },
    { max: 5, text: '보통', className: 'is-good' },
    { max: 6, text: '강함', className: 'is-strong' },
    { max: 7, text: '매우 강함', className: 'is-very-strong' }
  ];

  // Rough heuristic (length tiers + character variety) matching the server's
  // actual policy (utils/validators.js PASSWORD_RE) — purely a UX hint, the
  // server re-validates regardless of what this shows.
  function scorePassword(pw) {
    let score = 0;
    if (pw.length >= 10) score += 1;
    if (pw.length >= 14) score += 1;
    if (pw.length >= 20) score += 1;
    if (/[a-z]/.test(pw)) score += 1;
    if (/[A-Z]/.test(pw)) score += 1;
    if (/[0-9]/.test(pw)) score += 1;
    if (/[!@#$%^&*_+=?-]/.test(pw)) score += 1;
    return score;
  }

  function wire(passwordId, confirmId) {
    const pwEl = document.getElementById(passwordId);
    if (!pwEl) return;

    const meter = document.createElement('div');
    meter.className = 'password-strength';
    meter.hidden = true;
    const bar = document.createElement('div');
    bar.className = 'password-strength__bar';
    const label = document.createElement('span');
    label.className = 'password-strength__label';
    meter.appendChild(bar);
    meter.appendChild(label);
    pwEl.insertAdjacentElement('afterend', meter);

    function updateStrength() {
      const pw = pwEl.value;
      if (!pw) {
        meter.hidden = true;
        return;
      }
      meter.hidden = false;
      const score = scorePassword(pw);
      const level = STRENGTH_LEVELS.find((l) => score <= l.max) || STRENGTH_LEVELS[STRENGTH_LEVELS.length - 1];
      bar.className = 'password-strength__bar ' + level.className;
      bar.style.width = Math.round((score / 7) * 100) + '%';
      label.textContent = level.text;
    }

    pwEl.addEventListener('input', updateStrength);

    const confirmEl = confirmId ? document.getElementById(confirmId) : null;
    if (!confirmEl) return;

    const matchMsg = document.createElement('p');
    matchMsg.className = 'password-match-msg';
    confirmEl.insertAdjacentElement('afterend', matchMsg);

    function updateMatch() {
      const confirmVal = confirmEl.value;
      if (!confirmVal) {
        matchMsg.textContent = '';
        matchMsg.className = 'password-match-msg';
        return;
      }
      if (confirmVal === pwEl.value) {
        matchMsg.textContent = '✓ 비밀번호가 일치합니다';
        matchMsg.className = 'password-match-msg is-match';
      } else {
        matchMsg.textContent = '✗ 비밀번호가 일치하지 않습니다';
        matchMsg.className = 'password-match-msg is-mismatch';
      }
    }

    pwEl.addEventListener('input', updateMatch);
    confirmEl.addEventListener('input', updateMatch);
  }

  wire('password', 'passwordConfirm'); // register.ejs
  wire('newPassword', 'newPasswordConfirm'); // mypage.ejs
})();
