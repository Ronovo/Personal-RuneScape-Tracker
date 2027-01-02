import type { Request, Response } from 'express';
import { accountView, extractBearerToken, mintAccountToken, mintLanToken, sendSignedIn } from './auth.js';
import { MAX_PASSWORD_LENGTH, MAX_USERNAME_LENGTH, characters, trimSpaces } from '../shared/accountRules.js';
import { MAX_SECURITY_ANSWER, normalizeAnswer } from '../shared/securityQuestions.js';
import { parseBankrolls } from './accounts.js';
import type { Accounts, SavedBankroll } from './accounts.js';
import { httpError } from './errors.js';
import { jsonFields, readBody } from './jsonStore.js';
import type { PlayerAccess } from './playerAccess.js';
import type { Settings } from './settings.js';
import { UNAUTHORIZED } from '../shared/api.js';

type Handler = (req: Request, res: Response) => Promise<void>;

export interface AuthRoutes {
  authStatus: Handler;
  authMintToken: Handler;
  authMe: Handler;
  authRelease: Handler;
  authBankrolls: Handler;
}

/** The routes that make an account, log in to one and reset its password. */
export interface AccountRoutes {
  authRegister: Handler;
  authLogin: Handler;
  authResetQuestion: Handler;
  authResetPassword: Handler;
}

export function readCredentials(fields: Readonly<Record<string, unknown>>): { username: string; password: string } {
  const { username, password } = fields;
  if (typeof username !== 'string' || typeof password !== 'string') {
    throw httpError('Username and password are required', 400);
  }
  // Reject oversized inputs before they reach scrypt - a multi-MB password
  // under concurrency is a cheap CPU-exhaustion vector.
  const trimmed = trimSpaces(username);
  if (characters(trimmed) > MAX_USERNAME_LENGTH || characters(password) > MAX_PASSWORD_LENGTH) {
    throw httpError('Username or password too long', 400);
  }
  return { username: trimmed, password };
}

// Bucket names are "Playing as" names (or the guest bucket), so short; a cap
// on how many keeps one request from growing the user record without bound.
const MAX_BANKROLLS = 50;

function readBankrolls(body: unknown): Record<string, SavedBankroll> {
  const sent = jsonFields(jsonFields(body)?.bankrolls);
  if (!sent) {
    throw httpError('Invalid JSON body', 400);
  }
  if (Object.keys(sent).length > MAX_BANKROLLS) {
    throw httpError('Too many bankrolls', 400);
  }
  return parseBankrolls(sent);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function authRoutes(settings: Settings, accounts: Accounts, access: PlayerAccess): AuthRoutes {
  async function authStatus(_req: Request, res: Response): Promise<void> {
    switch (settings.posture) {
      case 'lan':
        res.json({ mode: 'lan', accounts: false, lanToken: await mintLanToken(settings.jwtSecret) });
        break;
      case 'public':
        res.json({
          mode: 'public',
          accounts: true,
          ...(settings.portfolio ? { portfolio: true, portfolioUrl: settings.portfolio.url } : {}),
        });
        break;
      case 'guest':
        res.json({ mode: 'guest', accounts: false });
        break;
    }
  }

  async function authMintToken(req: Request, res: Response): Promise<void> {
    switch (settings.posture) {
      case 'lan':
        // LAN posture has no accounts; the LAN token is the plugin token.
        res.json({ token: await mintLanToken(settings.jwtSecret) });
        break;
      case 'public': {
        const user = await access.account(extractBearerToken(req));
        res.json({ token: await mintAccountToken(settings.jwtSecret, user.id, user.tokenVersion) });
        break;
      }
      case 'guest':
        throw httpError(UNAUTHORIZED, 401);
    }
  }

  async function authMe(req: Request, res: Response): Promise<void> {
    res.json(accountView(await access.account(extractBearerToken(req))));
  }

  async function authRelease(req: Request, res: Response): Promise<void> {
    const user = await access.account(extractBearerToken(req));
    const { rsn } = readBody(req.body);
    if (typeof rsn !== 'string') {
      throw httpError('Invalid username', 400);
    }
    res.json(accountView(await access.release(user.id, rsn)));
  }

  async function authBankrolls(req: Request, res: Response): Promise<void> {
    const user = await access.account(extractBearerToken(req));
    res.json({ bankrolls: await accounts.mergeBankrolls(user.id, readBankrolls(req.body)) });
  }

  return { authStatus, authMintToken, authMe, authRelease, authBankrolls };
}

/** Each route answers 404 on a server whose posture has no accounts. */
export function accountRoutes(settings: Settings, accounts: Accounts): AccountRoutes {
  if (settings.posture !== 'public') {
    const off = (): never => {
      throw httpError('Accounts are not enabled on this server', 404);
    };
    return { authRegister: off, authLogin: off, authResetQuestion: off, authResetPassword: off };
  }
  const { jwtSecret } = settings;

  async function authRegister(req: Request, res: Response): Promise<void> {
    const fields = readBody(req.body);
    const { username, password } = readCredentials(fields);
    const user = await accounts.registerUser(username, password, text(fields.question), text(fields.answer));
    await sendSignedIn(jwtSecret, res, user, 201);
  }

  async function authLogin(req: Request, res: Response): Promise<void> {
    const { username, password } = readCredentials(readBody(req.body));
    await sendSignedIn(jwtSecret, res, await accounts.loginUser(username, password));
  }

  // Two steps: the username brings up its security question, then the answer
  // and a new password change it.
  async function authResetQuestion(req: Request, res: Response): Promise<void> {
    const trimmed = trimSpaces(text(readBody(req.body).username));
    if (!trimmed || characters(trimmed) > MAX_USERNAME_LENGTH) {
      throw httpError('Enter your username', 400);
    }
    res.json({ question: await accounts.securityQuestionFor(trimmed) });
  }

  async function authResetPassword(req: Request, res: Response): Promise<void> {
    const fields = readBody(req.body);
    const { username, password } = readCredentials(fields);
    const { answer } = fields;
    // An answer longer than any that can be set is wrong without asking scrypt.
    if (typeof answer !== 'string' || characters(normalizeAnswer(answer)) > MAX_SECURITY_ANSWER) {
      throw httpError('That answer is wrong', 400);
    }
    await accounts.resetPassword(username, answer, password);
    res.json({ reset: true });
  }

  return { authRegister, authLogin, authResetQuestion, authResetPassword };
}
