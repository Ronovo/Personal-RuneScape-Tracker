// The Log in, Register and Link Your Account pages. All go back to the main page once signed in.

import { PASSWORD_RULE, USERNAME_RULE } from '../shared/accountRules.js';
import { MAX_SECURITY_ANSWER, SECURITY_QUESTIONS } from '../shared/securityQuestions.js';
import { el, errorMessage, escapeHtml } from './format.js';
import { syncBankrolls } from './identity.js';
import {
  linkPortfolioAccount, loginAccount, newPortfolioAccount, portfolioPending, registerAccount,
  resetPassword, resetQuestion, wirePortfolioButton,
} from './auth.js';
import { loadPosture } from './session.js';

function fieldValue(id: string): string {
  return el<HTMLInputElement | HTMLSelectElement>(id).value;
}

function showMessage(text: string, isError = false): void {
  const message = el('accountMessage');
  message.hidden = !text;
  message.textContent = text;
  message.classList.toggle('error', isError);
}

function fillSecurityFields(): void {
  const options = SECURITY_QUESTIONS.map((q) => `<option>${escapeHtml(q)}</option>`).join('');
  for (const select of document.querySelectorAll<HTMLSelectElement>('.question-select')) {
    select.innerHTML = `<option value="">Pick a question</option>${options}`;
  }
  for (const input of document.querySelectorAll<HTMLInputElement>('.answer-input')) {
    input.maxLength = MAX_SECURITY_ANSWER;
  }
}

function fillRules(): void {
  for (const note of document.querySelectorAll('.username-rule')) note.textContent = USERNAME_RULE;
  for (const note of document.querySelectorAll('.password-rule')) note.textContent = PASSWORD_RULE;
}

function showForm(id: string): void {
  for (const form of document.querySelectorAll<HTMLFormElement>('.account-form')) {
    form.hidden = form.id !== id;
  }
  el<HTMLElement | null>('loginLinks')?.toggleAttribute('hidden', id !== 'loginForm');
  showMessage('');
}

function onSubmit(id: string, handler: () => Promise<void>, fallback: string): void {
  el<HTMLFormElement | null>(id)?.addEventListener('submit', (e) => {
    e.preventDefault();
    void handler().catch((err: unknown) => showMessage(errorMessage(err, fallback), true));
  });
}

async function finishSignIn(): Promise<void> {
  await syncBankrolls();
  location.href = 'index.html';
}

function requireSamePassword(passwordId: string, confirmId: string): void {
  if (fieldValue(passwordId) !== fieldValue(confirmId)) {
    throw new Error('Passwords do not match');
  }
}

function wireRegister(): void {
  onSubmit('registerForm', async () => {
    requireSamePassword('registerPassword', 'registerConfirm');
    await registerAccount(fieldValue('registerUsername').trim(), fieldValue('registerPassword'),
      fieldValue('registerQuestion'), fieldValue('registerAnswer'));
    await finishSignIn();
  }, 'Registration failed');
}

function wirePagePortfolioButton(portfolioUrl: string | undefined): void {
  const portfolioBtn = el<HTMLElement | null>('pagePortfolioBtn');
  if (portfolioUrl && portfolioBtn) {
    el('portfolioLink').hidden = false;
    wirePortfolioButton(portfolioBtn, portfolioUrl);
  }
}

// A failed portfolio login lands on login.html?error=<reason>. The reason comes
// out of the address bar straight away so a reload or a shared link won't show it again.
function showLoginError(): void {
  const error = new URLSearchParams(location.search).get('error');
  if (!error) return;
  history.replaceState(null, '', location.pathname);
  showMessage(error, true);
}

function wireLogin(): void {
  showLoginError();
  onSubmit('loginForm', async () => {
    await loginAccount(fieldValue('loginUsername').trim(), fieldValue('loginPassword'));
    await finishSignIn();
  }, 'Log in failed');

  el<HTMLElement | null>('forgotLink')?.addEventListener('click', (e) => {
    e.preventDefault();
    showForm('resetForm');
  });
  el<HTMLElement | null>('resetBackBtn')?.addEventListener('click', () => {
    location.href = 'login.html';
  });

  const question = el('resetQuestion');
  const answerField = el('resetAnswerField');
  const submitBtn = el('resetSubmitBtn');
  const firstStepLabel = submitBtn.textContent;
  const showSecondStep = (second: boolean): void => {
    for (const field of [question, answerField, el('resetPasswordField'), el('resetConfirmField'), el('resetPasswordRule')]) {
      field.hidden = !second;
    }
    el<HTMLInputElement>('resetUsername').readOnly = second;
    submitBtn.textContent = second ? 'Reset password' : firstStepLabel;
  };
  onSubmit('resetForm', async () => {
    const username = fieldValue('resetUsername').trim();
    if (answerField.hidden) {
      question.textContent = await resetQuestion(username);
      showSecondStep(true);
      el<HTMLElement | null>('resetAnswer')?.focus();
      return;
    }
    requireSamePassword('resetPassword', 'resetConfirm');
    await resetPassword(username, fieldValue('resetAnswer'), fieldValue('resetPassword'));
    el<HTMLFormElement>('resetForm').reset();
    showSecondStep(false);
    showForm('loginForm');
    showMessage('Password changed. Log in with your new password.');
  }, 'Reset failed');
}

// The first portfolio login: link a tracker account the player already has,
// or make a new one. The code comes out of the address bar straight away so a
// reload or a shared link can't replay it.
async function wireLinkPage(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const code = params.get('link') ?? '';
  history.replaceState(null, '', location.pathname);
  try {
    const name = await portfolioPending(code);
    el('linkName').textContent = name;
    el<HTMLInputElement>('linkUsername').value = name;
  } catch (err) {
    showForm('');
    showMessage(errorMessage(err, 'Log in with your portfolio account again.'), true);
    return;
  }
  onSubmit('linkForm', async () => {
    await linkPortfolioAccount(code, fieldValue('linkUsername').trim(), fieldValue('linkPassword'));
    await finishSignIn();
  }, 'Linking failed');
  const newButton = el<HTMLButtonElement | null>('linkNewBtn');
  newButton?.addEventListener('click', () => {
    newButton.disabled = true;
    void newPortfolioAccount(code)
      .then(finishSignIn)
      .catch((err: unknown) => {
        newButton.disabled = false;
        showMessage(errorMessage(err, 'Could not make the account'), true);
      });
  });
  el<HTMLElement | null>('linkPassword')?.focus();
}

async function mountAccountPage(): Promise<void> {
  const posture = await loadPosture();
  if (posture.mode !== 'public') {
    showForm('');
    showMessage('Accounts are not turned on for this server.');
    return;
  }
  fillSecurityFields();
  fillRules();
  wirePagePortfolioButton(posture.portfolioUrl);
  if (el<HTMLElement | null>('registerForm')) wireRegister();
  if (el<HTMLElement | null>('loginForm')) wireLogin();
  if (el<HTMLElement | null>('linkForm')) await wireLinkPage();
}

document.addEventListener('DOMContentLoaded', () => {
  void mountAccountPage();
});
