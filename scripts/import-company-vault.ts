import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createCompanyVault } from '../src/server/company-vault.ts';

const source = resolve(process.argv[2] || '.local/obsidian-vaults/Al Narjis');
const vault = createCompanyVault(resolve(process.env.NOD_DATA_ROOT || '.local'));
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
let imported = 0;
let unchanged = 0;
async function importFolder(folder: string, prefix = '') {
  for (const item of await readdir(folder, { withFileTypes: true })) {
    if (item.name.startsWith('.')) continue;
    const path = `${prefix}${item.name}`;
    if (item.isDirectory()) await importFolder(join(folder, item.name), `${path}/`);
    else if (item.isFile()) {
      const bytes = await readFile(join(folder, item.name));
      let existing: Buffer | undefined;
      try {
        existing = await readFile(await vault.safe(path));
      } catch (error) {
        if (
          (error as NodeJS.ErrnoException).code !== 'ENOENT' &&
          (error as { statusCode?: number }).statusCode !== 404
        )
          throw error;
      }
      if (existing) {
        if (hash(existing) !== hash(bytes))
          throw new Error(
            'An imported vault file differs from its source. Review it before retrying.',
          );
        unchanged++;
      } else {
        await vault.save(path, bytes);
        imported++;
      }
      if (hash(await readFile(await vault.safe(path))) !== hash(bytes))
        throw new Error('Vault file verification failed.');
    }
  }
}
await importFolder(source);
const index = await vault.list();
console.log(
  JSON.stringify({
    imported,
    unchanged,
    verified: imported + unchanged,
    graphLinks: index.links.length,
  }),
);
