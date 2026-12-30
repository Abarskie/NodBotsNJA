import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { accessKey } from './access.ts';
import { createCompanyVault } from './company-vault.ts';

type Company = { id: string; name: string; port: number; databasePort: number };
const run = promisify(execFile);
const currentId = process.env.NOD_COMPANY_ID || 'al-narjis';
const children = new Map<string, ChildProcess>();
const starting = new Map<string, Promise<string>>();
const failure = (message: string, statusCode = 409) =>
  Object.assign(new Error(message), { statusCode });

export async function registerCompanyWorkspaces(app: FastifyInstance, dataRoot: string) {
  const primary = !process.env.NOD_COMPANY_MANAGER;
  const root = resolve(process.env.NOD_COMPANY_ROOT || dataRoot);
  const registry = join(root, 'companies.json');
  const initial: Company = {
    id: 'al-narjis',
    name: 'Al Narjis',
    port: Number(process.env.PORT || 4310),
    databasePort: 54329,
  };
  await mkdir(root, { recursive: true });
  if (primary) {
    await writeFile(registry, JSON.stringify([initial]), { flag: 'wx', mode: 0o600 }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      },
    );
  }
  const list = async () =>
    z
      .array(
        z.object({
          id: z.string().regex(/^[a-z0-9-]+$/),
          name: z.string(),
          port: z.number().int(),
          databasePort: z.number().int(),
        }),
      )
      .parse(JSON.parse(await readFile(registry, 'utf8')));
  let writing = Promise.resolve();
  async function create(name: string) {
    let company!: Company;
    const operation = writing.then(async () => {
      const companies = await list();
      if (companies.some((item) => item.name.toLowerCase() === name.toLowerCase()))
        throw failure('A company with this name already exists.', 409);
      const slot = companies.length;
      if (slot > 100) throw failure('The workspace limit has been reached.', 409);
      company = { id: randomUUID(), name, port: 4410 + slot, databasePort: 54400 + slot };
      const draft = `${registry}.${randomUUID()}`;
      await writeFile(draft, JSON.stringify([...companies, company]), { mode: 0o600 });
      await rename(draft, registry);
    });
    writing = operation.catch(() => {});
    await operation;
    return company;
  }
  async function open(company: Company): Promise<string> {
    const directory = company.id === initial.id ? root : join(root, 'companies', company.id);
    if (company.id !== initial.id) {
      if (!starting.has(company.id))
        starting.set(
          company.id,
          start(company, directory).catch((error) => {
            starting.delete(company.id);
            throw error;
          }),
        );
      await starting.get(company.id);
    }
    return `http://localhost:${company.port}/#access=${await accessKey(directory)}`;
  }
  async function start(company: Company, directory: string) {
    const project = `nod-company-${company.id}`;
    await mkdir(join(directory, 'workspaces'), { recursive: true });
    const vault = createCompanyVault(directory);
    if (!(await vault.list()).entries.length) {
      await vault.save(
        'Overview.md',
        `# ${company.name.replace(/[\r\n]/g, ' ')}\n\nCompany knowledge starts here.\n\n[[Clients/Index]] · [[Projects/Index]] · [[Processes/Index]] · [[Decisions/Index]] · [[Lessons/Index]]\n`,
      );
      for (const folder of ['Clients', 'Projects', 'Processes', 'Decisions', 'Lessons']) {
        await vault.save(`${folder}/Index.md`, `# ${folder}\n\n[[Overview]]\n`);
      }
    }
    const secretsPath = join(directory, 'environment.json');
    let secrets: { password: string; vaultKey: string };
    try {
      secrets = JSON.parse(await readFile(secretsPath, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      secrets = {
        password: randomBytes(32).toString('base64url'),
        vaultKey: randomBytes(32).toString('base64'),
      };
      await writeFile(secretsPath, JSON.stringify(secrets), { mode: 0o600, flag: 'wx' });
    }
    const { stdout } = await run('docker', ['compose', 'config', '--format', 'json'], {
      maxBuffer: 4_000_000,
    }).catch(() => {
      throw failure('Docker could not read the source installation configuration.');
    });
    const config = JSON.parse(stdout);
    config.name = project;
    config.services.postgres.environment.POSTGRES_PASSWORD = secrets.password;
    config.services.postgres.ports = [
      {
        target: 5432,
        published: String(company.databasePort),
        host_ip: '127.0.0.1',
        protocol: 'tcp',
      },
    ];
    config.services.workspace.volumes = [
      { type: 'bind', source: join(directory, 'workspaces'), target: '/workspace' },
      { type: 'volume', source: 'workspace-tools', target: '/home/node' },
    ];
    for (const [name, service] of Object.entries(config.services) as [
      string,
      Record<string, unknown>,
    ][]) {
      delete service.build;
      if (name === 'browser') service.image = 'nod-local-browser';
      if (name === 'workspace') service.container_name = `${project}-${name}`;
      if (name === 'browser') service.container_name = `nod-browser-${company.id}`;
    }
    for (const [name, volume] of Object.entries(config.volumes) as [
      string,
      Record<string, unknown>,
    ][])
      volume.name = `${project}_${name}`;
    for (const [name, network] of Object.entries(config.networks || {}) as [
      string,
      Record<string, unknown>,
    ][])
      network.name = `${project}_${name}`;
    const compose = join(directory, 'compose.json');
    await writeFile(compose, JSON.stringify(config), { mode: 0o600 });
    try {
      await run('docker', ['compose', '-f', compose, 'up', '-d', '--wait'], {
        timeout: 180_000,
        maxBuffer: 2_000_000,
      });
    } catch {
      throw failure(
        'The company containers could not start. Check Docker Desktop and available ports, then retry.',
      );
    }
    await writeFile(join(directory, '.env'), '', { mode: 0o600 });
    const environment: NodeJS.ProcessEnv = {};
    for (const name of [
      'PATH',
      'SystemRoot',
      'WINDIR',
      'TEMP',
      'TMP',
      'USERPROFILE',
      'LOCALAPPDATA',
      'APPDATA',
      'DOCKER_CONFIG',
      'DOCKER_HOST',
      'DOCKER_CONTEXT',
    ])
      environment[name] = process.env[name];
    Object.assign(environment, {
      NODE_ENV: 'production',
      DOTENV_CONFIG_PATH: join(directory, '.env'),
      PORT: String(company.port),
      NOD_DATA_ROOT: directory,
      NOD_VAULT_KEY: secrets.vaultKey,
      DATABASE_URL: `postgresql://nod:${secrets.password}@127.0.0.1:${company.databasePort}/nod`,
      WORKSPACE_CONTAINER: `${project}-workspace`,
      BROWSER_CONTAINER: `nod-browser-${company.id}`,
      NOD_COMPANY_ID: company.id,
      NOD_COMPANY_ROOT: root,
      NOD_COMPANY_MANAGER: String(initial.port),
    });
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts'], {
      env: environment,
      stdio: 'ignore',
      windowsHide: true,
    });
    children.set(company.id, child);
    let exited = false;
    child.once('exit', () => {
      exited = true;
      children.delete(company.id);
      starting.delete(company.id);
    });
    child.once('error', () => {
      exited = true;
      children.delete(company.id);
      starting.delete(company.id);
    });
    for (let attempt = 0; attempt < 120; attempt++) {
      if (exited) throw failure('The company server exited during startup.');
      let ready = false;
      try {
        const response = await fetch(`http://127.0.0.1:${company.port}/api/company-workspaces`, {
          headers: { Cookie: `nod-access-${company.port}=${await accessKey(directory)}` },
          signal: AbortSignal.timeout(1000),
        });
        ready = response.ok && (await response.json()).currentId === company.id;
      } catch {}
      if (ready) {
        try {
          await run(process.execPath, ['scripts/setup-agency-bots.mjs'], {
            env: environment,
            timeout: 60_000,
          });
          return company.id;
        } catch {
          child.kill();
          throw failure(
            'The company server started, but its specialist agents could not be initialized. Open the workspace again to retry.',
          );
        }
      }
      await new Promise((done) => setTimeout(done, 500));
    }
    child.kill();
    throw failure('The company server did not become ready within one minute.');
  }
  async function manager(method: string, path: string, body?: unknown) {
    const key = await accessKey(root);
    const response = await fetch(`http://127.0.0.1:${process.env.NOD_COMPANY_MANAGER}${path}`, {
      method,
      headers: {
        Cookie: `nod-access-${process.env.NOD_COMPANY_MANAGER}=${key}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(240_000),
    });
    const result = await response.json();
    if (!response.ok)
      throw failure(result.error || 'The workspace manager refused the request.', response.status);
    return result;
  }
  app.get('/api/company-workspaces', async () => ({
    currentId,
    workspaces: (await list()).map(({ id, name }) => ({ id, name })),
  }));
  app.post('/api/company-workspaces', async (request) => {
    const input = z
      .object({ name: z.string().trim().min(1).max(80) })
      .strict()
      .parse(request.body);
    if (!primary) return manager('POST', '/api/company-workspaces', input);
    const company = await create(input.name);
    return { id: company.id, name: company.name };
  });
  app.post<{ Params: { id: string } }>('/api/company-workspaces/:id/open', async (request) => {
    const company = (await list()).find(({ id }) => id === request.params.id);
    if (!company) throw failure('The company workspace does not exist.', 404);
    if (!primary) return manager('POST', `/api/company-workspaces/${company.id}/open`);
    return { url: await open(company) };
  });
  if (primary) {
    app.addHook('onListen', async () => {
      for (const company of (await list()).slice(1))
        void open(company).catch(() =>
          console.error(
            'A company workspace could not resume. Open it from the switcher to retry.',
          ),
        );
    });
    app.addHook('onClose', async () => {
      for (const child of children.values()) child.kill();
    });
  }
}
