import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));

const project = 'voca-release';
const network = 'voca-release_voca-network';
const image = 'voca-release-migration:1.0.0';
const envPath = '.env.release';
const lockPath = '.env.release.init.lock';
const volumes = { postgres: 'voca-release_postgres_data', redis: 'voca-release_redis_data' };
const mountPaths = { postgres: '/var/lib/postgresql/data', redis: '/data' };
const services = Object.keys(volumes);
const dockerEnv = { ...process.env };
for (const key of ['POSTGRES_PASSWORD', 'JWT_SECRET', 'COMPOSE_PROFILES', 'COMPOSE_ENV_FILES']) {
  delete dockerEnv[key];
}

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

function docker(args, label, input) {
  const result = spawnSync('docker', args, {
    env: dockerEnv, input, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  // Docker and Compose errors can include interpolated configuration values.
  requireCondition(result.status === 0, label + ' failed (' + (result.error?.code ?? result.status) + ').');
  return result.stdout.trim();
}

function compose(args, label) {
  return docker(['compose', '--project-name', project, '--env-file', envPath,
    '--file', 'docker-compose.release.yml', ...args], label);
}

function releasePassword() {
  const existed = existsSync(envPath);
  let content = readFileSync(existed ? envPath : '.env.release.example', 'utf8');
  const values = parseEnv(content);
  const newline = content.includes('\r\n') ? '\r\n' : '\n';
  let changed = !existed;
  for (const key of ['POSTGRES_PASSWORD', 'JWT_SECRET']) {
    if (values[key]) continue;
    const definition = new RegExp('^[\\t ]*(?:export[\\t ]+)?' + key + '[\\t ]*=.*$', 'gm');
    const matches = [...content.matchAll(definition)];
    requireCondition(matches.length <= 1, 'Duplicate blank release secret keys.');
    const bytes = randomBytes(32).toString('hex');
    if (matches.length === 1) {
      // Replace simple empty definitions; leave unfamiliar dotenv syntax for manual review.
      requireCondition(/=\s*(?:(?:""|'')\s*)?(?:#.*)?$/.test(matches[0][0]), 'Unsupported blank secret definition.');
      content = content.replace(definition, key + '=' + bytes);
    } else {
      if (content && !content.endsWith('\n')) content += newline;
      content += key + '=' + bytes + newline;
    }
    values[key] = bytes;
    changed = true;
  }
  requireCondition(/^[a-f0-9]+$/i.test(values.POSTGRES_PASSWORD), 'Existing release PostgreSQL password must be hexadecimal.');
  if (changed) writeFileSync(envPath, content, { mode: 0o600, flag: existed ? 'w' : 'wx' });
  return values.POSTGRES_PASSWORD;
}

function assertComposePlan(password) {
  const config = JSON.parse(compose(['config', '--format', 'json'], 'Compose configuration validation'));
  requireCondition(config.name === project, 'Unexpected Compose project.');
  requireCondition(Object.keys(config.services).sort().join(',') === 'api,dispatcher,postgres,redis,worker',
    'Unexpected Compose service list.');
  requireCondition(Object.keys(config.networks).length === 1 && config.networks['voca-network']?.name === network &&
    !config.networks['voca-network'].external, 'Unexpected release network configuration.');
  requireCondition(config.services.postgres.environment.POSTGRES_PASSWORD === password &&
    config.services.postgres.environment.POSTGRES_USER === 'voca' &&
    config.services.postgres.environment.POSTGRES_DB === 'voca', 'Unexpected PostgreSQL configuration.');
  for (const service of services) {
    const spec = config.services[service];
    const [mount] = spec.volumes ?? [];
    requireCondition(!spec.ports?.length && !spec.network_mode && Object.keys(spec.networks ?? {}).join(',') === 'voca-network',
      'Release data services must use only the private project bridge with no published ports.');
    requireCondition(!spec.depends_on && spec.volumes?.length === 1 && mount.type === 'volume' &&
      mount.target === mountPaths[service] && config.volumes[mount.source]?.name === volumes[service] &&
      !config.volumes[mount.source].external, 'Unexpected release volume or service dependency.');
  }
}

function inspectResources(requireRunning) {
  const ids = docker(['ps', '-aq', '--filter', 'label=com.docker.compose.project=' + project],
    'Release container inventory').split(/\r?\n/).filter(Boolean);
  const seen = new Set();
  const allowedContainers = new Set();
  for (const id of ids) {
    // Inspect only labels, network and mount metadata. Environment values are excluded.
    const fields = ['.Config.Labels', '.NetworkSettings.Networks', '.Mounts', '.HostConfig.PortBindings', '.State', '.Id'];
    const template = fields.map(field => '{{json ' + field + '}}').join('\n');
    const [labels, attachments, mounts, ports, state, fullId] = docker(
      ['inspect', '--format', template, id], 'Release container inspection').split(/\r?\n/).map(JSON.parse);
    const service = labels['com.docker.compose.service'];
    if (!services.includes(service)) {
      requireCondition(!state.Running && !state.Restarting, 'An application service in the release project is active.');
      continue;
    }
    requireCondition(!seen.has(service), 'Duplicate release data service containers.');
    seen.add(service);
    allowedContainers.add(fullId);
    requireCondition(!Object.keys(ports ?? {}).length &&
      Object.keys(attachments ?? {}).join(',') === network, 'A release data container has unexpected ports or networks.');
    requireCondition(mounts.length === 1 && mounts[0].Type === 'volume' && mounts[0].Name === volumes[service] &&
      mounts[0].Destination === mountPaths[service], 'A release data container has an unexpected mount.');
    if (requireRunning) requireCondition(state.Running && state.Health?.Status === 'healthy', 'A release data service is not healthy.');
  }
  const networkNames = docker(['network', 'ls', '--format', '{{.Name}}'], 'Docker network inventory').split(/\r?\n/);
  if (networkNames.includes(network)) {
    const [info] = JSON.parse(docker(['network', 'inspect', network], 'Release network inspection'));
    requireCondition(info.Driver === 'bridge' && info.Labels?.['com.docker.compose.project'] === project &&
      info.Labels?.['com.docker.compose.network'] === 'voca-network', 'Release network name belongs to an unexpected network.');
    requireCondition(Object.keys(info.Containers ?? {}).every(id => allowedContainers.has(id)),
      'An unexpected container is attached to the release network.');
  } else requireCondition(!requireRunning, 'Release network is missing.');
  const volumeNames = docker(['volume', 'ls', '--format', '{{.Name}}'], 'Docker volume inventory').split(/\r?\n/);
  for (const service of services) {
    if (!volumeNames.includes(volumes[service])) {
      requireCondition(!requireRunning, 'A release volume is missing.');
      continue;
    }
    const [info] = JSON.parse(docker(['volume', 'inspect', volumes[service]], 'Release volume inspection'));
    requireCondition(info.Driver === 'local' && !Object.keys(info.Options ?? {}).length &&
      info.Labels?.['com.docker.compose.project'] === project &&
      info.Labels?.['com.docker.compose.volume'] === service + '_data', 'A release volume has unexpected ownership or storage options.');
    const users = docker(['ps', '-aq', '--filter', 'volume=' + volumes[service]], 'Release volume attachment inspection')
      .split(/\r?\n/).filter(Boolean);
    requireCondition(users.every(id => [...allowedContainers].some(fullId => fullId.startsWith(id))),
      'A non-release container has a release volume mounted.');
  }
  if (requireRunning) requireCondition(seen.size === 2, 'Expected two healthy release data containers.');
}

let lock;
try {
  lock = openSync(lockPath, 'wx', 0o600);
  const password = releasePassword();
  assertComposePlan(password);
  inspectResources(false);
  docker(['build', '--target', 'release-migration', '--tag', image, '.'], 'Release migration image build');
  compose(['up', '-d', '--wait', '--no-deps', '--no-recreate', ...services], 'Release PostgreSQL and Redis start');
  inspectResources(true);
  console.log('Verified voca-release: healthy PostgreSQL and Redis, dedicated volumes and bridge, no published database ports.');

  // Pass only the PostgreSQL password, over stdin. The JWT and cloud settings stay on the host.
  const result = spawnSync('docker', ['run', '--rm', '-i', '--network', network,
    '--security-opt', 'no-new-privileges:true', image], {
    env: dockerEnv, input: password + '\n', encoding: 'utf8', maxBuffer: 1024 * 1024,
  });
  if (result.stdout) process.stdout.write(result.stdout);
  requireCondition(result.status === 0, 'Release migration container stopped (' + (result.error?.code ?? result.status) + ').');
  inspectResources(true);
} catch (error) {
  // Report only controlled messages. Unexpected errors can contain file content.
  if (error.code === 'EEXIST') console.error('Release initialization lock already exists.');
  else if (error.constructor === Error && !error.code) console.error(error.message);
  else console.error('Release initialization stopped before completing.');
  process.exitCode = 1;
} finally {
  if (lock !== undefined) {
    closeSync(lock);
    unlinkSync(lockPath);
  }
}
