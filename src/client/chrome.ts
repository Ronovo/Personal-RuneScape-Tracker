// The page header every page shares: nav tabs, the landing page's cards, the
// "Playing as" control and the account/auth panel. Imported for its side effect
// by pages that need nothing else from it.

import { errorMessage, escapeHtml, el, latestRequest } from './format.js';
import { BANKROLL_CHANGE_EVENT, syncBankrolls } from './identity.js';
import {
  SESSION_CHANGE_EVENT, emitSessionChange, knownPlayers, loadSession, playAs, releasePlayingAs, signOut, stopPlayingAs,
} from './session.js';
import {
  AUTH_MESSAGE_HTML, COPY_TOKEN_BUTTON_HTML, COPY_TOKEN_LABEL, accountChipHtml, authLinksHtml, copyText,
  mintPluginToken, portfolioLogin, wirePortfolioButton,
} from './auth.js';

/** Phone-width layouts: the GE grid and the Flip cards switch at this width. */
export const MOBILE_MQ = window.matchMedia('(max-width: 700px)');

type NavLink = { href: string; label: string; blurb: string; alsoActive?: string[] };

// `blurb` is one line describing the tab; the landing page cards are built from
// it, so a new tab shows up there without touching index.html.
const NAV_LINKS: NavLink[] = [
  {
    href: 'character.html',
    label: 'Character',
    blurb: "Look up a player's hiscores - skills, bosses, minigames - plus synced quests, diaries, combat achievements and collection log."
  },
  {
    href: 'leagues.html',
    label: 'Leagues Tasks',
    blurb: 'Browse completed Leagues Task Randomizer tasks, filtered by region, difficulty and activity type.'
  },
  {
    href: 'ge.html',
    label: 'Grand Exchange',
    blurb: "Browse the market: search any item, or see what's rising, dropping and most heavily traded over the last 24 hours.",
    alsoActive: ['item.html']
  },
  {
    href: 'flip.html',
    label: 'Flip Helper',
    blurb: 'Find and evaluate flips by margin, ROI or GP/hr, with a bankroll calculator and a watchlist.'
  },
];

let authNotice: { text: string; isError: boolean } | null = null;

function currentPage(): string {
  const path = location.pathname;
  return path.slice(path.lastIndexOf('/') + 1);
}

function mountNav(): void {
  const nav = document.querySelector('header nav');
  if (!nav) return;

  const page = currentPage();
  nav.innerHTML = NAV_LINKS.map(({ href, label, alsoActive }) => {
    const active = page === href || (alsoActive?.includes(page) ?? false);
    const cls = active ? ' class="active"' : '';
    return `<a href="${href}"${cls}>${escapeHtml(label)}</a>`;
  }).join('');
}

// Landing page only: the same tabs as cards, so there is somewhere to read
// what each one is for before clicking into it.
function mountHomeLinks(): void {
  const host = el<HTMLElement | null>('homeLinks');
  if (!host) return;

  host.innerHTML = NAV_LINKS.map(({ href, label, blurb }) => `
    <a class="home-link" href="${href}">
      <span class="home-link-title">${escapeHtml(label)}</span>
      <span class="home-link-blurb">${escapeHtml(blurb)}</span>
    </a>`).join('');
}

function showAuthMessage(text: string, isError = false): void {
  const box = el<HTMLElement | null>('authMessage');
  if (!box) return;
  box.hidden = false;
  box.textContent = text;
  box.classList.toggle('error', isError);
}

// LAN posture: the browser already holds the LAN token (auto-stored from
// /api/auth/status). This chip just copies it into RuneLite via the shared
// #authCopyTokenBtn handler wired in wireAccountButtons().
function mountLanTokenChip(host: HTMLElement): void {
  const wrap = document.createElement('span');
  wrap.className = 'session-token';
  wrap.innerHTML = COPY_TOKEN_BUTTON_HTML;
  host.appendChild(wrap);
}

let copyLabelTimer: number | undefined;

function clearCopyTimer(): void {
  if (copyLabelTimer !== undefined) {
    window.clearTimeout(copyLabelTimer);
    copyLabelTimer = undefined;
  }
}

function flashCopyButton(btn: HTMLButtonElement, text: string, isError: boolean, revertMs: number): void {
  clearCopyTimer();
  btn.textContent = text;
  btn.disabled = false;
  btn.classList.toggle('error', isError);
  copyLabelTimer = window.setTimeout(() => {
    copyLabelTimer = undefined;
    if (el<HTMLElement | null>('authCopyTokenBtn') !== btn) return;
    btn.textContent = COPY_TOKEN_LABEL;
    btn.disabled = false;
    btn.classList.remove('error');
  }, revertMs);
}

function wireAccountButtons(): void {
  clearCopyTimer();

  const copyBtn = el<HTMLButtonElement | null>('authCopyTokenBtn');
  copyBtn?.addEventListener('click', () => void (async () => {
    copyBtn.disabled = true;
    try {
      const token = await mintPluginToken();
      await copyText(token);
      flashCopyButton(copyBtn, 'Token copied', false, 5000);
    } catch {
      flashCopyButton(copyBtn, 'Copy failed', true, 3000);
    }
  })());

  el<HTMLElement | null>('authSignOutBtn')?.addEventListener('click', signOut);
}

// Release: the first click says what will be deleted and the second does it.
// A re-drawn header starts over, so switching player never carries the
// question across to another name.
function wireRelease(rsn: string): void {
  const releaseBtn = el<HTMLButtonElement | null>('authReleaseBtn');
  if (!releaseBtn) return;
  let asked = false;
  releaseBtn.addEventListener('click', () => {
    if (!asked) {
      asked = true;
      releaseBtn.textContent = 'Confirm release';
      showAuthMessage(`Release ${rsn}? Its synced data and watchlist are deleted from this server, and whoever syncs as ${rsn} next claims it. Click again to confirm.`);
      return;
    }
    releaseBtn.disabled = true;
    void releasePlayingAs(rsn).then(
      () => {
        authNotice = { text: `Released ${rsn}.`, isError: false };
        emitSessionChange();
      },
      (err: unknown) => {
        asked = false;
        releaseBtn.disabled = false;
        releaseBtn.textContent = 'Release';
        showAuthMessage(errorMessage(err, 'Could not release that name'), true);
      },
    );
  });
}

function wireAuthLinks(portfolioUrl: string | undefined): void {
  el<HTMLElement | null>('authLoginBtn')?.addEventListener('click', () => {
    location.href = 'login.html';
  });
  el<HTMLElement | null>('authRegisterBtn')?.addEventListener('click', () => {
    location.href = 'register.html';
  });
  const portfolioBtn = el<HTMLElement | null>('authPortfolioBtn');
  if (portfolioBtn && portfolioUrl) {
    wirePortfolioButton(portfolioBtn, portfolioUrl);
  }
}

// The portfolio login callback lands on /?portfolio=<code>. The code comes out of the
// address bar straight away so a reload or a shared link can't replay it.
async function consumePortfolioLogin(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const code = params.get('portfolio');
  if (!code) return;
  params.delete('portfolio');
  const query = params.toString();
  history.replaceState(null, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
  try {
    await portfolioLogin(code);
  } catch (err) {
    authNotice = { text: errorMessage(err, 'Portfolio login failed'), isError: true };
  }
}

function playingAsHtml(rsn: string | null): string {
  if (rsn) {
    return `
      <span class="session-identity-name"><span class="session-identity-label">Playing as </span><strong>${escapeHtml(rsn)}</strong></span>
      <button id="sessionSwitchBtn" type="button">Switch</button>`;
  }
  const known = knownPlayers();
  return `
      <input id="sessionUsernameInput" type="text" placeholder="Your OSRS name" autocomplete="off" list="sessionKnownUsers" />
      <datalist id="sessionKnownUsers">${known.map((n) => `<option value="${escapeHtml(n)}"></option>`).join('')}</datalist>
      <button id="sessionSetBtn" type="button">Play as</button>`;
}

function wirePlayingAs(rsn: string | null): void {
  if (rsn) {
    el<HTMLElement | null>('sessionSwitchBtn')?.addEventListener('click', stopPlayingAs);
    return;
  }

  const input = el<HTMLInputElement>('sessionUsernameInput');
  const submit = () => playAs(input.value);
  el('sessionSetBtn').addEventListener('click', submit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });
}

// A header drawn for an older session must not land on top of a newer one.
const startSessionBar = latestRequest();

async function mountSessionBar(): Promise<void> {
  const box = el<HTMLElement | null>('sessionBar');
  if (!box) return;

  const isCurrent = startSessionBar();
  const { posture, account, playingAs, claimed } = await loadSession();
  if (!isCurrent()) {
    return;
  }
  const portfolioUrl = posture.mode === 'public' ? posture.portfolioUrl : undefined;
  const jwtMode = posture.mode === 'public';
  // Public hosts hide Playing as until Sign in succeeds; LAN/guest always show it.
  const showPlayingAs = !jwtMode || Boolean(account);
  const identityParts: string[] = [];
  let authPanel = '';

  if (showPlayingAs) identityParts.push(playingAsHtml(playingAs));

  if (jwtMode) {
    if (account) {
      identityParts.push(accountChipHtml(account, claimed));
      authPanel = AUTH_MESSAGE_HTML;
    } else {
      authPanel = authLinksHtml(Boolean(portfolioUrl));
    }
  }

  box.innerHTML = [
    identityParts.length ? `<span class="session-identity">${identityParts.join('')}</span>` : '',
    authPanel,
  ].filter(Boolean).join('');

  if (showPlayingAs) wirePlayingAs(playingAs);

  if (posture.mode === 'lan') mountLanTokenChip(box);
  wireAuthLinks(portfolioUrl);
  wireAccountButtons();
  if (playingAs) wireRelease(playingAs);
  if (authNotice) {
    showAuthMessage(authNotice.text, authNotice.isError);
    authNotice = null;
  }
}

async function mountChrome(): Promise<void> {
  mountNav();
  mountHomeLinks();
  await consumePortfolioLogin();
  const bankrollsChanged = await syncBankrolls();
  await mountSessionBar();
  if (bankrollsChanged) {
    window.dispatchEvent(new Event(BANKROLL_CHANGE_EVENT));
  }
}

document.addEventListener('DOMContentLoaded', () => {
  mountChrome().catch((err) => console.error('[chrome] could not build the page header:', err));
});

// Anything that changes the identity - here or on a page - re-renders the bar,
// so no caller has to remember to.
window.addEventListener(SESSION_CHANGE_EVENT, () => {
  void mountSessionBar();
});
