// A real Postgres in memory (PGlite) with every migration applied, plus a small stand-in for the Supabase client
// that the engine code can use unchanged. Tests run against the actual database rules, not a description of them.
import { PGlite } from '@electric-sql/pglite';
import { mock } from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '../../supabase/migrations');

// The parts of Supabase that the migrations lean on: logins, file storage, roles.
const SUPABASE_SHIM = `
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb, raw_app_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean);
  create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  create role anon; create role authenticated; create role service_role;
`;

export type Pg = PGlite;

/** `upTo`: stop after that migration ("0011"), to test what the next one does to existing data. */
export async function makePg(upTo = '9999'): Promise<Pg> {
  const pg = new PGlite();
  await pg.exec(SUPABASE_SHIM);
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql') && f.slice(0, 4) <= upTo).sort()) {
    await pg.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
  }
  return pg;
}

export async function rows<T = any>(pg: Pg, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await pg.query<T>(sql, params)).rows;
}

/** Creates a teammate and returns their id. The very first one becomes the owner, exactly as in production. */
export async function addUser(pg: Pg, email: string, role?: string, active = true): Promise<string> {
  const [user] = await rows<{ id: string }>(pg, `insert into auth.users (email, raw_user_meta_data, raw_app_meta_data) values ($1, '{}', '{}') returning id`, [email]);
  if (role) await pg.query(`update profiles set role = $2, active = $3 where id = $1`, [user!.id, role, active]);
  return user!.id;
}

/** Runs `fn` as a visitor (anon) or a signed-in teammate, the way the dashboard reaches the database. */
export async function as<T>(pg: Pg, who: 'anon' | string, fn: () => Promise<T>, headers: Record<string, string> = {}): Promise<T> {
  const role = who === 'anon' ? 'anon' : 'authenticated';
  const sub = who === 'anon' ? '' : who;
  await pg.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.headers', $2, false)`, [sub, JSON.stringify(headers)]);
  await pg.exec(`set role ${role}`);
  try {
    return await fn();
  } finally {
    await pg.exec('reset role');
    await pg.query(`select set_config('request.jwt.claim.sub', '', false), set_config('request.headers', '', false)`);
  }
}

// ── Supabase client stand-in ────────────────────────────────

type Res = { data: any; error: { message: string } | null; count?: number };

const OPS: Record<string, string> = { eq: '=', neq: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=', like: 'like', ilike: 'ilike' };

/** "links(id, screen_id)" in a select becomes the linked row as an object, following the "<table>_id" column. */
function columns(table: string, cols: string): string {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of cols) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts
    .map((p) => {
      const embed = /^(\w+)\((.*)\)$/.exec(p);
      if (!embed) return p === '*' ? `${table}.*` : `${table}.${p}`;
      const [, other, inner] = embed;
      const fk = `${other!.replace(/s$/, '')}_id`;
      return `(select row_to_json(x) from (select ${inner} from ${other} where ${other}.id = ${table}.${fk}) x) as ${other}`;
    })
    .join(', ');
}

class Query implements PromiseLike<Res> {
  private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private cols = '*';
  private head = false;
  private values: any;
  private conflict?: string;
  private where: string[] = [];
  private params: unknown[] = [];
  private orderBy: string[] = [];
  private max?: number;
  private mode?: 'single' | 'maybe';

  constructor(
    private readonly db: FakeDb,
    private readonly table: string,
  ) {}

  private p(v: unknown) {
    this.params.push(v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
    return `$${this.params.length}`;
  }
  private cond(col: string, op: string, value: string) {
    if (op === 'is') return `${col} is ${value === 'null' ? 'null' : value}`;
    if (op === 'in') return `${col} = any(${this.p(value.replace(/^\(|\)$/g, '').split(','))})`;
    return `${col} ${OPS[op]} ${this.p(value)}`;
  }

  select(cols = '*', opts?: { head?: boolean; count?: string }) {
    if (this.op === 'select') {
      this.cols = cols;
      this.head = Boolean(opts?.head);
    }
    return this;
  }
  insert(v: any) { this.op = 'insert'; this.values = v; return this; }
  update(v: any) { this.op = 'update'; this.values = v; return this; }
  upsert(v: any, o?: { onConflict?: string }) { this.op = 'upsert'; this.values = v; this.conflict = o?.onConflict; return this; }
  delete() { this.op = 'delete'; return this; }
  eq(c: string, v: unknown) { this.where.push(`${c} = ${this.p(v)}`); return this; }
  neq(c: string, v: unknown) { this.where.push(`${c} <> ${this.p(v)}`); return this; }
  lt(c: string, v: unknown) { this.where.push(`${c} < ${this.p(v)}`); return this; }
  lte(c: string, v: unknown) { this.where.push(`${c} <= ${this.p(v)}`); return this; }
  gte(c: string, v: unknown) { this.where.push(`${c} >= ${this.p(v)}`); return this; }
  like(c: string, v: string) { this.where.push(`${c} like ${this.p(v)}`); return this; }
  in(c: string, v: unknown[]) { this.where.push(`${c} = any(${this.p(v)})`); return this; }
  is(c: string, v: null | boolean) { this.where.push(`${c} is ${v === null ? 'null' : v}`); return this; }
  not(c: string, op: string, v: unknown) { this.where.push(`not (${this.cond(c, op, String(v))})`); return this; }
  or(expr: string) {
    const parts = expr.split(',').map((s) => {
      const [c, op, ...rest] = s.split('.');
      return this.cond(c!, op!, rest.join('.'));
    });
    this.where.push(`(${parts.join(' or ')})`);
    return this;
  }
  order(c: string, o?: { ascending?: boolean }) { this.orderBy.push(`${c} ${o?.ascending === false ? 'desc' : 'asc'}`); return this; }
  limit(n: number) { this.max = n; return this; }
  single() { this.mode = 'single'; return this; }
  maybeSingle() { this.mode = 'maybe'; return this; }

  then<A = Res, B = never>(ok?: ((r: Res) => A | PromiseLike<A>) | null, fail?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return this.run().then(ok, fail);
  }

  private sql(): string {
    const w = this.where.length ? ` where ${this.where.join(' and ')}` : '';
    if (this.op === 'select') {
      if (this.head) return `select count(*)::int as n from ${this.table}${w}`;
      const order = this.orderBy.length ? ` order by ${this.orderBy.join(', ')}` : '';
      return `select ${columns(this.table, this.cols)} from ${this.table}${w}${order}${this.max ? ` limit ${this.max}` : ''}`;
    }
    if (this.op === 'update') {
      const sets = Object.keys(this.values).map((k) => `${k} = ${this.p(this.values[k])}`);
      return `update ${this.table} set ${sets.join(', ')}${w} returning *`;
    }
    if (this.op === 'delete') return `delete from ${this.table}${w} returning *`;
    const list = Array.isArray(this.values) ? this.values : [this.values];
    const keys = Object.keys(list[0]);
    const tuples = list.map((v) => `(${keys.map((k) => this.p(v[k])).join(', ')})`);
    const conflict = this.op === 'upsert' ? ` on conflict ${this.conflict ? `(${this.conflict})` : ''} do nothing` : '';
    return `insert into ${this.table} (${keys.join(', ')}) values ${tuples.join(', ')}${conflict} returning *`;
  }

  private async run(): Promise<Res> {
    try {
      const failure = this.db.failNext.get(`${this.op}:${this.table}`);
      if (failure) {
        this.db.failNext.delete(`${this.op}:${this.table}`);
        return { data: null, error: { message: failure } };
      }
      const result = (await this.db.pg.query<any>(this.sql(), this.params)).rows;
      if (this.head) return { data: null, count: result[0].n, error: null };
      if (this.mode === 'single' && result.length !== 1) return { data: null, error: { message: `expected one row, got ${result.length}` } };
      if (this.mode) return { data: result[0] ?? null, error: null };
      return { data: result, error: null };
    } catch (e) {
      return { data: null, error: { message: (e as Error).message } };
    }
  }
}

export class FakeDb {
  /** "update:messages" → error message: makes the next such call fail, to test how the engine copes. */
  readonly failNext = new Map<string, string>();
  readonly storage = { from: () => ({ download: async () => ({ data: null, error: { message: 'no storage in tests' } }), upload: async () => ({ error: null }) }) };
  constructor(readonly pg: Pg) {}
  from(table: string) {
    return new Query(this, table);
  }
}

/** Swaps the engine's database module for one backed by this test database. Call before importing engine code. */
export function mockEngineDb(pg: Pg) {
  const db = new FakeDb(pg);
  const value = async (table: 'settings' | 'secrets', key: string) => {
    const [row] = await rows(pg, `select value from ${table} where key = $1`, [key]);
    if (!row) return '';
    return typeof row.value === 'string' ? row.value : '';
  };
  mock.module(engineUrl('db.ts'), {
    namedExports: {
      db,
      must: (r: Res) => {
        if (r.error) throw new Error(r.error.message);
        return r.data;
      },
      getSetting: (key: string) => value('settings', key),
      getSecret: (key: string) => value('secrets', key),
      onChange: () => undefined,
      startRealtime: () => () => undefined,
    },
  });
  return db;
}

export const engineUrl = (path: string) => new URL(`../../apps/engine/src/${path}`, import.meta.url).href;
