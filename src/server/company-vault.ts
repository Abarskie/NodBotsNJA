import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, posix, resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

export type CompanyVaultEntry = {
  path: string;
  title: string;
  size: number;
  modifiedAt: string;
  kind: 'note' | 'file';
};

const noteLimit = 2 * 1024 * 1024;
const attachmentLimit = 90 * 1024 * 1024;
const versionOf = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const failure = (message: string, statusCode = 400) =>
  Object.assign(new Error(message), { statusCode });
const pathInput = z.string().min(1).max(1024);
const locks = new Map<string, Promise<void>>();

export function vaultPath(value: string) {
  const parts = value.split('/');
  if (
    value.includes('\\') ||
    parts.some(
      (part) =>
        !part || part.startsWith('.') || /[:\x00-\x1f<>"|?*]/.test(part) || /[. ]$/.test(part),
    ) ||
    parts.some((part) => /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)) ||
    /\.(pem|key|pfx|p12|kdbx|env|ovpn|gpg|asc)$/i.test(value)
  )
    throw failure('Choose a regular file path inside the company vault.');
  return value;
}

export function vaultLinks(entries: CompanyVaultEntry[], notes: Map<string, string>) {
  const known = new Set(entries.map((entry) => entry.path));
  const links = new Map<string, { source: string; target: string }>();
  for (const [source, text] of notes) {
    const references = [
      ...[...text.matchAll(/!?\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)].map((match) => match[1]),
      ...[...text.matchAll(/!?\[[^\]]*\]\(([^\s)]+)(?:\s+[^)]*)?\)/g)].map((match) => match[1]),
    ];
    for (const reference of references) {
      let target: string;
      try {
        target = decodeURIComponent(reference.split('#')[0]);
      } catch {
        continue;
      }
      if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/')) continue;
      const relative = posix.normalize(posix.join(posix.dirname(source), target));
      const candidates = [relative, `${relative}.md`, target, `${target}.md`];
      const selected = candidates.find((candidate) => known.has(candidate));
      const matching = selected
        ? []
        : entries.filter(
            (entry) => entry.path === target || basename(entry.path, '.md') === target,
          );
      target = selected ?? (matching.length === 1 ? matching[0].path : '');
      if (target && target !== source) links.set(`${source}\0${target}`, { source, target });
    }
  }
  return [...links.values()];
}

export function createCompanyVault(dataRoot: string) {
  const root = resolve(dataRoot, 'company-vault');
  async function exclusive<T>(action: () => Promise<T>) {
    const previous = locks.get(root) ?? Promise.resolve();
    let release = () => {};
    const pending = new Promise<void>((done) => {
      release = done;
    });
    locks.set(root, pending);
    await previous;
    try {
      return await action();
    } finally {
      release();
      if (locks.get(root) === pending) locks.delete(root);
    }
  }
  async function directory(path: string) {
    await mkdir(path, { recursive: true, mode: 0o700 });
    if (!(await lstat(path)).isDirectory())
      throw failure('Company vault directories must be regular directories.', 409);
  }
  async function safe(value: string, create = false) {
    vaultPath(value);
    await directory(root);
    let current = root;
    const parts = value.split('/');
    for (const part of parts.slice(0, -1)) {
      current = join(current, part);
      if (create) await directory(current);
      else if (
        !(
          await lstat(current).catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') throw failure('Company vault path is unavailable.', 404);
            throw error;
          })
        ).isDirectory()
      )
        throw failure('Company vault path is unavailable.', 404);
    }
    const target = join(current, parts.at(-1)!);
    const info = await lstat(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    if (info && !info.isFile()) throw failure('Company vault paths must be regular files.', 409);
    if (!info && !create) throw failure('Company vault file does not exist.', 404);
    return target;
  }
  async function read(path: string) {
    if (extname(path).toLowerCase() !== '.md') throw failure('Notes must use the .md extension.');
    const target = await safe(path);
    const info = await lstat(target);
    if (info.size > noteLimit) throw failure('This note exceeds the 2 MB limit.', 413);
    const text = await readFile(target, 'utf8');
    return { path, text, version: versionOf(text) };
  }
  async function attachment(path: string) {
    const target = await safe(path);
    if ((await lstat(target)).size > attachmentLimit)
      throw failure('This attachment exceeds the 90 MB limit.', 413);
    return readFile(target);
  }
  async function save(path: string, data: string | Buffer, version?: string) {
    return exclusive(async () => {
      const target = await safe(path, true);
      const existing = await readFile(target).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return undefined;
      });
      if (existing ? version !== versionOf(existing) : version !== undefined)
        throw failure('The file changed. Reload it before saving.', 409);
      const temporary = join(dirname(target), `.draft-${randomUUID()}`);
      try {
        await writeFile(temporary, data, { flag: 'wx', mode: 0o600 });
        await rename(temporary, target);
      } finally {
        await unlink(temporary).catch(() => {});
      }
      return { path, version: versionOf(data) };
    });
  }
  async function remove(path: string, version: string) {
    return exclusive(async () => {
      const target = await safe(path);
      if (versionOf(await readFile(target)) !== version)
        throw failure('The file changed. Reload it before deleting.', 409);
      await unlink(target);
      return { removed: true };
    });
  }
  async function list(query = '') {
    await directory(root);
    const entries: CompanyVaultEntry[] = [];
    const notes = new Map<string, string>();
    async function visit(folder: string, prefix: string) {
      for (const item of await readdir(folder, { withFileTypes: true })) {
        const path = `${prefix}${item.name}`;
        try {
          vaultPath(path);
        } catch {
          continue;
        }
        if (item.isDirectory()) await visit(join(folder, item.name), `${path}/`);
        else if (item.isFile()) {
          const info = await lstat(join(folder, item.name));
          if (!info.isFile()) continue;
          const kind = extname(path).toLowerCase() === '.md' ? 'note' : 'file';
          const text =
            kind === 'note' && info.size <= noteLimit
              ? await readFile(join(folder, item.name), 'utf8')
              : '';
          if (kind === 'note') notes.set(path, text);
          entries.push({
            path,
            title: basename(path, kind === 'note' ? '.md' : undefined),
            kind,
            size: info.size,
            modifiedAt: info.mtime.toISOString(),
          });
        }
      }
    }
    await visit(root, '');
    entries.sort((a, b) => a.path.localeCompare(b.path));
    const visible = query
      ? entries.filter((entry) =>
          `${entry.path}\n${notes.get(entry.path) ?? ''}`
            .toLowerCase()
            .includes(query.toLowerCase()),
        )
      : entries;
    const paths = new Set(visible.map((entry) => entry.path));
    return {
      entries: visible,
      links: vaultLinks(entries, notes).filter(
        (link) => paths.has(link.source) && paths.has(link.target),
      ),
    };
  }
  async function preflight(action: string, input: unknown) {
    if (action === 'company_vault_copy') {
      const target = await safe(z.object({ path: pathInput }).strict().parse(input).path);
      if ((await lstat(target)).size > attachmentLimit)
        throw failure('This attachment exceeds the 90 MB limit.', 413);
      return;
    }
    const { path, text, version } = z
      .object({ path: pathInput, text: z.string().optional(), version: z.string().optional() })
      .strict()
      .parse(input);
    vaultPath(path);
    if (extname(path).toLowerCase() !== '.md') throw failure('Notes must use the .md extension.');
    if (action === 'company_vault_delete') {
      if (!version) throw failure('Read this note before deleting it.');
      await safe(path);
      return;
    }
    if (action !== 'company_vault_save' || text === undefined)
      throw failure('Choose a company vault action and provide note text.');
    if (Buffer.byteLength(text) > noteLimit)
      throw failure('This note exceeds the 2 MB limit.', 413);
  }
  async function manage(action: string, input: unknown) {
    if (action === 'company_vault_search')
      return list(z.object({ query: z.string().max(500).default('') }).parse(input).query);
    if (action === 'company_vault_read')
      return read(z.object({ path: pathInput }).parse(input).path);
    await preflight(action, input);
    const { path, text, version } = input as { path: string; text?: string; version?: string };
    if (action === 'company_vault_delete') return remove(path, version!);
    return save(path, text!, version);
  }
  return { root, read, save, remove, list, safe, preflight, manage, attachment };
}

export function registerCompanyVault(app: FastifyInstance, dataRoot: string) {
  const vault = createCompanyVault(dataRoot);
  app.get('/api/company-vault', async (request) => {
    const { q } = z.object({ q: z.string().max(500).optional() }).parse(request.query);
    return vault.list(q);
  });
  app.get('/api/company-vault/graph', async () => {
    const { entries, links } = await vault.list();
    return {
      nodes: entries.map((entry) => ({ id: entry.path, path: entry.path, label: entry.title })),
      links,
    };
  });
  app.get('/api/company-vault/note', async (request) =>
    vault.read(z.object({ path: pathInput }).parse(request.query).path),
  );
  app.put('/api/company-vault/note', { bodyLimit: noteLimit + 8192 }, async (request) => {
    const { path, text, version } = z
      .object({ path: pathInput, text: z.string(), version: z.string().optional() })
      .strict()
      .parse(request.body);
    if (extname(path).toLowerCase() !== '.md') throw failure('Notes must use the .md extension.');
    if (Buffer.byteLength(text) > noteLimit)
      throw failure('This note exceeds the 2 MB limit.', 413);
    return vault.save(path, text, version);
  });
  app.delete('/api/company-vault/note', async (request) => {
    const { path, version } = z
      .object({ path: pathInput, version: z.string() })
      .strict()
      .parse(request.body);
    return vault.remove(path, version);
  });
  app.post(
    '/api/company-vault/attachment',
    { bodyLimit: Math.ceil(attachmentLimit * 1.4) },
    async (request) => {
      const { path, data } = z
        .object({
          path: pathInput,
          data: z
            .string()
            .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
        })
        .strict()
        .parse(request.body);
      if (extname(path).toLowerCase() === '.md')
        throw failure('Use the note editor to save Markdown.');
      const bytes = Buffer.from(data, 'base64');
      if (bytes.length > attachmentLimit)
        throw failure('This attachment exceeds the 90 MB limit.', 413);
      return vault.save(path, bytes);
    },
  );
  app.get('/api/company-vault/attachment', async (request, reply) => {
    const { path } = z.object({ path: pathInput }).parse(request.query);
    const target = await vault.safe(path);
    if ((await lstat(target)).size > attachmentLimit)
      throw failure('This attachment exceeds the 90 MB limit.', 413);
    return reply
      .type('application/octet-stream')
      .header('X-Content-Type-Options', 'nosniff')
      .header(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(basename(path))}`,
      )
      .send(await readFile(target));
  });
}
