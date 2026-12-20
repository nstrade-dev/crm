// Logging a Telegram account in from the dashboard: phone number → code from Telegram → cloud password if it has one.
// The half-finished login lives in memory for 10 minutes; the finished session goes to `secrets`.
import { Api, password as srp, type TelegramClient } from 'teleproto';
import { db, must } from '../db.ts';
import type { JobRow } from '../types.ts';
import { log } from '../util.ts';
import { friendly, type AccountRow } from './plan.ts';
import { accountName, adopt, credentials, makeClient, SESSION } from './runtime.ts';

interface Pending { client: TelegramClient; phone: string; hash: string; at: number }
const pending = new Map<string, Pending>();
const TTL_MS = 10 * 60_000;

function sweep() {
  for (const [id, p] of pending) {
    if (Date.now() - p.at > TTL_MS) {
      pending.delete(id);
      void p.client.destroy().catch(() => undefined);
    }
  }
}

const field = (job: JobRow, key: string) => {
  const value = job.payload[key];
  return typeof value === 'string' ? value.trim() : '';
};

/** Codes and passwords must not stay in the jobs table, which teammates can read. */
async function forget(job: JobRow) {
  await db.from('jobs').update({ payload: { account_id: job.payload.account_id } }).eq('id', job.id);
}

async function account(job: JobRow): Promise<AccountRow> {
  const id = field(job, 'account_id');
  if (!id) throw new Error('"account_id" is required');
  return must(await db.from('reaction_accounts').select('*').eq('id', id).single()) as AccountRow;
}

function phoneOf(row: AccountRow) {
  const phone = row.phone.replace(/[\s()-]/g, '');
  if (!/^\+?\d{7,15}$/.test(phone)) throw new Error('Use the full phone number with country code, e.g. +62812…');
  return phone.startsWith('+') ? phone : `+${phone}`;
}

/** Step 1: Telegram sends a code to the account. */
export async function loginStart(job: JobRow) {
  sweep();
  const row = await account(job);
  const creds = await credentials();
  if (!creds) throw new Error('Add the Telegram app keys first (Setup guide, step 1).');
  const old = pending.get(row.id);
  if (old) {
    pending.delete(row.id);
    await old.client.destroy().catch(() => undefined);
  }
  const phone = phoneOf(row);
  const client = makeClient('', creds, row.proxy, accountName(row));
  try {
    await client.connect();
    const sent = await client.sendCode(creds, phone);
    if (sent.emailRequired) throw new Error('Telegram wants this account to add a login email first. Open the Telegram app on that phone, then try again.');
    pending.set(row.id, { client, phone, hash: sent.phoneCodeHash, at: Date.now() });
    return { via: sent.isCodeViaApp ? 'app' : 'sms' };
  } catch (e) {
    await client.destroy().catch(() => undefined);
    throw new Error(friendly(e));
  }
}

async function finish(row: AccountRow, p: Pending) {
  const session = (p.client.session.save() as unknown as string) || '';
  if (!session) throw new Error('Telegram did not return a session. Try again.');
  const me = await p.client.getMe();
  pending.delete(row.id);
  await p.client.destroy().catch(() => undefined);
  must(await db.from('secrets').upsert({ key: SESSION(row.id), value: session, updated_at: new Date().toISOString() }));
  await db.from('reaction_accounts').update({
    status: 'connecting',
    status_detail: null,
    telegram_id: me.id.toString(),
    username: me.username ?? null,
    name: [me.firstName, me.lastName].filter(Boolean).join(' '),
  }).eq('id', row.id);
  log('reaction', `${accountName(row)} logged in`);
  await adopt(row.id);
  return { done: true };
}

function current(row: AccountRow): Pending {
  sweep();
  const p = pending.get(row.id);
  if (!p) throw new Error('This login has expired. Start again.');
  return p;
}

/** Step 2: the code the account received. May ask for the cloud password next. */
export async function loginCode(job: JobRow) {
  const code = field(job, 'code').replace(/\D/g, '');
  await forget(job);
  const row = await account(job);
  const p = current(row);
  if (!code) throw new Error('Type the code Telegram sent.');
  try {
    const result = await p.client.invoke(new Api.auth.SignIn({ phoneNumber: p.phone, phoneCodeHash: p.hash, phoneCode: code }));
    if (result instanceof Api.auth.AuthorizationSignUpRequired) throw new Error('No Telegram account uses this number yet. Sign up in the Telegram app first.');
  } catch (e) {
    if (/SESSION_PASSWORD_NEEDED/.test((e as { errorMessage?: string })?.errorMessage ?? String(e))) {
      const info = await p.client.invoke(new Api.account.GetPassword());
      return { password: true, hint: info.hint ?? '' };
    }
    throw new Error(friendly(e));
  }
  return finish(row, p);
}

/** Step 3 (only for accounts with two-step verification): the cloud password. */
export async function loginPassword(job: JobRow) {
  const secret = typeof job.payload.password === 'string' ? job.payload.password : '';
  await forget(job);
  const row = await account(job);
  const p = current(row);
  if (!secret) throw new Error('Type the account\'s cloud password.');
  try {
    const info = await p.client.invoke(new Api.account.GetPassword());
    await p.client.invoke(new Api.auth.CheckPassword({ password: await srp.computeCheck(info, secret) }));
  } catch (e) {
    throw new Error(friendly(e));
  }
  return finish(row, p);
}
