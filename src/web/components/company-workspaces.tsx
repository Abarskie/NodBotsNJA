import { lazy, Suspense, useEffect, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';
import './company-workspaces.css';
import { useCompanyConfirmation } from './company-confirmation';

const CompanyVault = lazy(() =>
  import('./company-vault').then((module) => ({ default: module.CompanyVault })),
);

type Company = { id: string; name: string };
type Companies = { currentId: string; workspaces: Company[] };
export function CompanyWorkspaces() {
  const [companies, setCompanies] = useState<Companies>();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [vaultOpen, setVaultOpen] = useState(false);
  const [vaultDirty, setVaultDirty] = useState(false);
  const confirmation = useCompanyConfirmation();
  useEffect(() => {
    const controller = new AbortController();
    const restore = new URL(window.location.href);
    if (restore.searchParams.get('restoreWorkspace') === '1') {
      restore.searchParams.delete('restoreWorkspace');
      window.history.replaceState(
        window.history.state,
        '',
        restore.pathname + restore.search + restore.hash,
      );
      try {
        const saved = window.localStorage.getItem('nod.company-last-route');
        if (saved && restore.pathname === '/') {
          const target = new URL(saved, window.location.origin);
          if (
            target.origin === window.location.origin &&
            /^\/bot\/[a-f0-9-]{36}$/.test(target.pathname)
          ) {
            window.location.replace(target.pathname + target.search);
          }
        }
      } catch {}
    }
    const saveRoute = () => {
      if (!/^\/(?:bot\/[a-f0-9-]{36})?$/.test(window.location.pathname)) return;
      try {
        window.localStorage.setItem(
          'nod.company-last-route',
          window.location.pathname + window.location.search,
        );
      } catch {}
    };
    window.addEventListener('pagehide', saveRoute);
    api<Companies>('/api/company-workspaces', { signal: controller.signal })
      .then(setCompanies)
      .catch((cause) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });
    return () => {
      controller.abort();
      window.removeEventListener('pagehide', saveRoute);
    };
  }, []);
  const current = companies?.workspaces.find((company) => company.id === companies.currentId);
  async function enter(id: string) {
    setBusy(true);
    setError('');
    try {
      const result = await api<{ url: string }>(
        `/api/company-workspaces/${encodeURIComponent(id)}/open`,
        { method: 'POST' },
      );
      const destination = new URL(result.url);
      destination.searchParams.set('restoreWorkspace', '1');
      window.location.assign(destination.href);
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }
  async function create(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const company = await api<Company>('/api/company-workspaces', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim() }),
      });
      await enter(company.id);
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }
  return (
    <div className="company-switcher">
      <button
        className="company-current"
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Switch company workspace${current ? `, current workspace ${current.name}` : ''}`}
      >
        <span>{current?.name ?? 'Company workspace'}</span>
        <span aria-hidden="true">⌄</span>
      </button>
      <button type="button" className="company-vault-link" onClick={() => setVaultOpen(true)}>
        Company Vault
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="company-picker" aria-describedby={undefined}>
          <DialogTitle>Company workspace</DialogTitle>
          <div className="company-options">
            {companies?.workspaces.map((company) => (
              <Button
                key={company.id}
                variant={company.id === companies.currentId ? 'secondary' : 'ghost'}
                disabled={busy}
                onClick={() => void enter(company.id)}
              >
                {company.name}
                {company.id === companies.currentId ? ' ✓' : ''}
              </Button>
            ))}
          </div>
          <form onSubmit={(event) => void create(event)}>
            <label htmlFor="company-name">Create workspace</label>
            <Input
              id="company-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={80}
              required
              placeholder="Company name"
              disabled={busy}
            />
            <Button type="submit" disabled={busy || !name.trim()}>
              {busy ? 'Opening workspace…' : 'Create workspace'}
            </Button>
          </form>
          {error && (
            <p role="alert" className="company-error">
              {error}
            </p>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={vaultOpen}
        onOpenChange={(next) => {
          void (async () => {
            if (
              !next &&
              vaultDirty &&
              !(await confirmation.ask('Discard the unsaved note changes?'))
            )
              return;
            setVaultOpen(next);
            if (!next) setVaultDirty(false);
          })();
        }}
      >
        {vaultOpen && (
          <DialogContent className="company-vault-dialog" aria-describedby={undefined}>
            <Suspense fallback={<p role="status">Opening company vault…</p>}>
              <CompanyVault company={current?.name ?? 'Company'} onDirty={setVaultDirty} />
            </Suspense>
          </DialogContent>
        )}
      </Dialog>
      {confirmation.dialog}
    </div>
  );
}
