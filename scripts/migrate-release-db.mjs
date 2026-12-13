import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import pg from 'pg';

const previousHash = 'a6ad4a907408e00bd18314699c16dad9d76f52bc255a908546ad7fcec9815f62';
const targetHash = 'de5f41466c33994708021134702584e6a65ed2f152d6687487455326fe1f44b3';
const invariant = 'voca:post-listen-absent';
const cleanup = '20261208T1148_remove_orphan_post_listen';
const indexes = '20261213T0855_add_feed_and_follow_indexes';
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

function runPrisma(env, args) {
  // In rc.11 an explicit --db prevents db init from advancing the local db ref.
  // The URL stays inside this disposable container and is omitted from logs.
  const command = args[0] === 'db' && args[1] === 'init' ? [...args, '--db', env.DATABASE_URL] : args;
  const result = spawnSync('./node_modules/.bin/prisma', command, {
    env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
  });
  const envelope = (result.stdout ?? '').split('\n').flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  }).findLast(record => record.kind === 'result')?.envelope;
  const code = envelope?.error?.code;
  const safeCode = /^[A-Z_]+\.[A-Z_]+$/.test(code ?? '') ? ' (' + code + ')' : '';
  requireCondition(result.status === 0 && envelope?.ok && envelope.result?.ok !== false,
    'Prisma ' + args.slice(0, 2).join(' ') + ' failed' + safeCode + '.');
  return envelope;
}

async function schema(client) {
  const { rows: [state] } = await client.query(
    "SELECT current_database() AS name, current_user AS role, " +
    "current_setting('server_version_num')::int / 10000 AS version, " +
    "to_regclass('public.\"postListen\"') IS NOT NULL AS orphan, " +
    "(SELECT count(*)::int FROM pg_tables WHERE schemaname='public') AS tables, " +
    "(SELECT count(*)::int FROM pg_indexes WHERE schemaname='public') AS indexes, " +
    "(SELECT count(*)::int FROM pg_class WHERE relnamespace='public'::regnamespace) AS public_objects, " +
    "(SELECT count(*)::int FROM pg_proc WHERE pronamespace='public'::regnamespace) AS public_routines, " +
    "(SELECT count(*)::int FROM pg_type WHERE typnamespace='public'::regnamespace) AS public_types, " +
    "(SELECT count(*)::int FROM pg_namespace WHERE nspname NOT IN ('public','information_schema') AND nspname NOT LIKE 'pg_%') AS custom_schemas",
  );
  requireCondition(state.name === 'voca' && state.role === 'voca' && state.version === 17,
    'Unexpected release database identity.');
  requireCondition(!state.orphan, 'Unexpected public.postListen relation. Release initialization stopped.');
  return state;
}

async function verifyIndexes(client) {
  const expected = new Map([
    ['follow_followingId_id_idx_15ba9548', ['follow', '("followingId", id)']],
    ['post_status_visibility_createdAt_idx_fc8dc8a1', ['post', '(status, visibility, "createdAt")']],
  ]);
  const { rows } = await client.query(
    'SELECT indexname, tablename, indexdef FROM pg_indexes WHERE schemaname=$1 AND indexname=ANY($2)',
    ['public', [...expected.keys()]],
  );
  requireCondition(rows.length === expected.size && rows.every(row => {
    const [table, columns] = expected.get(row.indexname);
    return row.tablename === table && row.indexdef.endsWith(' USING btree ' + columns);
  }), 'Unexpected release index definitions.');
}

async function initialize(client, prisma) {
  const ref = readJson('migrations/app/refs/v1.json');
  requireCondition(ref.hash === targetHash && ref.invariants?.length === 1 && ref.invariants[0] === invariant,
    'Unexpected v1 release ref.');
  requireCondition(readJson('src/prisma/contract.json').storage.storageHash === targetHash &&
    readJson('migrations/snapshots/' + previousHash + '/contract.json').storage.storageHash === previousHash,
    'Unexpected emitted release or bootstrap contract.');
  requireCondition(readJson('migrations/app/' + cleanup + '/migration.json').migrationHash ===
    'd2b3d683f1a2f475c13ede8f5ae8069c8d2ef11d752ef4ce84143fd18960c05f' &&
    readJson('migrations/app/' + indexes + '/migration.json').migrationHash ===
    '2f7b6b39663e555843e0308dd40cfe42f0c74f8b42527a55400720522f02ebf6',
    'Unexpected release migration package.');
  prisma(['migration', 'check']);
  const state = await schema(client);
  const empty = !state.public_objects && !state.public_routines && !state.public_types && !state.custom_schemas;
  console.log('Release catalog before initialization: ' + state.tables + ' public tables, ' + state.indexes + ' indexes.');
  if (empty) {
    const args = ['db', 'init', '--config', 'prisma.release-bootstrap.config.ts'];
    const initPlan = prisma([...args, '--dry-run']).result.plan;
    requireCondition(initPlan?.operations.length === 60 &&
      initPlan.operations.every(operation => operation.operationClass === 'additive'),
      'Unexpected pre-index bootstrap operations.');
    const initialized = prisma([...args, '--yes']).result;
    requireCondition(initialized.marker?.storageHash === previousHash, 'Unexpected bootstrap marker.');
    console.log('Initialized the empty database from the pre-index contract with 60 additive operations.');
  }
  const status = prisma(['migration', 'status', '--to', 'v1']);
  const current = status.result.spaces.find(space => space.space === 'app')?.currentContract;
  const missing = status.diagnostics.some(diagnostic => diagnostic.code === 'MIGRATION.MISSING_INVARIANTS');
  const preview = () => prisma(['db', 'migrate', '--show', '--from', '@db', '--to', 'v1']).result.migrations;
  if (current === previousHash) {
    const baseline = await schema(client);
    requireCondition(baseline.tables === 14 && baseline.indexes === 41, 'Unexpected pre-index release schema.');
    prisma(['db', 'verify', '--strict', '--config', 'prisma.release-bootstrap.config.ts']);
    const expected = missing ? [cleanup, indexes] : [indexes];
    const plan = preview();
    requireCondition(plan.length === expected.length && plan.every((step, i) => step.dirName === expected[i] &&
      step.from === previousHash && step.to === (step.dirName === cleanup ? previousHash : targetHash)),
      'Unexpected v1 migration preview.');
    console.log('Verified release migration preview: ' + expected.join(', ') + '.');
    const run = prisma(['db', 'migrate', '--to', 'v1', '--yes']).result;
    requireCondition(run.markerHash === targetHash && run.applied?.length === expected.length &&
      run.applied.every((step, i) => step.dirName === expected[i] && step.operationsExecuted === 2),
      'Unexpected v1 migration result.');
    console.log('Applied ' + run.applied.length + ' recorded v1 migration(s).');
  } else {
    requireCondition(current === targetHash && !missing, 'Unrecognized release state or required invariant missing.');
    console.log('Release marker already at v1. Running verification without applying migrations.');
  }
  const finalState = await schema(client);
  requireCondition(finalState.tables === 14 && finalState.indexes === 43, 'Unexpected final public schema counts.');
  await verifyIndexes(client);
  const verified = prisma(['db', 'verify', '--strict']).result;
  const finalStatus = prisma(['migration', 'status', '--to', 'v1']);
  requireCondition(verified.schema?.strict === true && verified.marker?.storageHash === targetHash,
    'Strict verification did not confirm the v1 marker.');
  requireCondition(finalStatus.result.summary === 'Up to date' && !finalStatus.diagnostics.length && preview().length === 0,
    'Release status has pending migrations or invariant diagnostics.');
  console.log('Verified v1: 14 public tables, 43 indexes, both composite indexes, no postListen, required invariant, strict contract match, and no pending migrations.');
}

const password = readFileSync(0, 'utf8').trim();
if (!/^[a-f0-9]+$/i.test(password)) {
  console.error('Invalid release database password input.');
  process.exit(1);
}
const databaseUrl = 'postgresql://voca:' + password + '@postgres:5432/voca';
const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
try {
  await client.connect();
  const { rows: [{ locked }] } = await client.query('SELECT pg_try_advisory_lock(1481591617, 14) AS locked');
  requireCondition(locked, 'Another release initializer holds the database lock.');
  await initialize(client, args => runPrisma({
    ...process.env, DATABASE_URL: databaseUrl, CI: 'true', JITI_FS_CACHE: 'false',
  }, args));
} catch (error) {
  if (error.constructor === Error && !error.code) console.log('Release migration stopped: ' + error.message);
  else console.log('Release database connection or catalog check failed.');
  process.exitCode = 1;
} finally {
  await client.end();
}
