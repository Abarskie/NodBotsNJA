import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import { api, errorMessage } from '../lib/api';
import { Button } from '../ui/button';
import { Input, Textarea } from '../ui/input';
import { DialogTitle } from '../ui/dialog';
import { useCompanyConfirmation } from './company-confirmation';

type Entry = { path: string; title: string; size: number; kind: 'note' | 'file' };
type Vault = { entries: Entry[]; links: { source: string; target: string }[] };
type Note = { path: string; text: string; version: string };

export function CompanyVault({
  company,
  onDirty,
}: {
  company: string;
  onDirty(dirty: boolean): void;
}) {
  const [vault, setVault] = useState<Vault>({ entries: [], links: [] });
  const [query, setQuery] = useState('');
  const [note, setNote] = useState<Note>();
  const [path, setPath] = useState('');
  const [text, setText] = useState('');
  const [graph, setGraph] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [localGraph, setLocalGraph] = useState(false);
  const [creating, setCreating] = useState(false);
  const [preview, setPreview] = useState(false);
  const confirmation = useCompanyConfirmation();
  const dirty = note ? text !== note.text : creating && Boolean(text || path);
  async function refresh() {
    setVault(await api<Vault>(`/api/company-vault?q=${encodeURIComponent(query)}`));
  }
  useEffect(() => {
    onDirty(Boolean(dirty));
  }, [dirty, onDirty]);
  useEffect(() => {
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<Vault>(`/api/company-vault?q=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then(setVault)
        .catch((cause) => {
          if (!controller.signal.aborted) setError(errorMessage(cause));
        });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  async function discard() {
    return !dirty || confirmation.ask('Discard the unsaved note changes?');
  }
  async function select(entry: Entry) {
    if (!(await discard())) return;
    if (entry.kind === 'file') {
      window.open(
        `/api/company-vault/attachment?path=${encodeURIComponent(entry.path)}`,
        '_blank',
        'noopener',
      );
      return;
    }
    void run(async () => {
      const loaded = await api<Note>(
        `/api/company-vault/note?path=${encodeURIComponent(entry.path)}`,
      );
      setNote(loaded);
      setPath(loaded.path);
      setText(loaded.text);
      setCreating(false);
      setGraph(false);
      setPreview(false);
    });
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    await run(async () => {
      await api('/api/company-vault/note', {
        method: 'PUT',
        body: JSON.stringify({ path, text, ...(note ? { version: note.version } : {}) }),
      });
      const loaded = await api<Note>(`/api/company-vault/note?path=${encodeURIComponent(path)}`);
      setNote(loaded);
      setCreating(false);
      await refresh();
      setSaved(true);
    });
  }
  async function upload(file: File) {
    await run(async () => {
      if (file.size > 90 * 1024 * 1024) throw new Error('Choose a file smaller than 90 MB.');
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('The attachment could not be read.'));
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.readAsDataURL(file);
      });
      await api('/api/company-vault/attachment', {
        method: 'POST',
        body: JSON.stringify({ path: `Attachments/${file.name}`, data }),
      });
      await refresh();
    });
  }
  const visible = vault.entries;
  function followLink(href: string) {
    let target = decodeURIComponent(href.replace(/^#vault\//, '').split('#')[0]);
    const directory = path.split('/').slice(0, -1);
    if (!href.startsWith('#vault/')) {
      for (const part of target.split('/')) {
        if (part === '..') directory.pop();
        else if (part !== '.') directory.push(part);
      }
      target = directory.join('/');
    }
    const entry = vault.entries.find(
      (item) =>
        item.path === target ||
        item.path === `${target}.md` ||
        item.path.split('/').pop()?.replace(/\.md$/, '') === target,
    );
    if (entry) select(entry);
    else
      setError(
        'That linked note is not in the current vault view. Clear the search or create the note first.',
      );
  }
  return (
    <div className="company-vault">
      <DialogTitle>{company} · Company Vault</DialogTitle>
      <div className="company-vault-toolbar">
        <Button variant={graph ? 'ghost' : 'secondary'} onClick={() => setGraph(false)}>
          Notes
        </Button>
        <Button variant={graph ? 'secondary' : 'ghost'} onClick={() => setGraph(true)}>
          Graph
        </Button>
        <Button
          disabled={busy}
          onClick={async () => {
            if (await discard()) {
              setNote(undefined);
              setCreating(true);
              setPath('');
              setText('');
              setGraph(false);
              setSaved(false);
            }
          }}
        >
          New note
        </Button>
        <label className="company-upload">
          Add file
          <input
            type="file"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
              event.target.value = '';
            }}
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="company-error">
          {error}
        </p>
      )}
      <div className="company-vault-body">
        <nav className="company-vault-files" aria-label="Company notes and files">
          <Input
            aria-label="Search company vault"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search notes and files"
          />
          {visible.map((entry) => (
            <button
              type="button"
              disabled={busy}
              key={entry.path}
              onClick={() => select(entry)}
              aria-current={note?.path === entry.path ? 'page' : undefined}
            >
              <strong>{entry.title}</strong>
              <small>{entry.path}</small>
            </button>
          ))}
          {!visible.length && <p>No notes or files found.</p>}
        </nav>
        <div className="company-vault-content">
          {graph ? (
            <>
              <label className="company-local-graph">
                <input
                  type="checkbox"
                  checked={localGraph}
                  disabled={!note}
                  onChange={(event) => setLocalGraph(event.target.checked)}
                />
                Show connections to the selected note
              </label>
              <VaultGraph
                vault={vault}
                selected={localGraph ? note?.path : undefined}
                onSelect={select}
              />
            </>
          ) : note || creating ? (
            <form className="company-note-editor" onSubmit={(event) => void save(event)}>
              <label htmlFor="company-note-path">Note path</label>
              <Input
                id="company-note-path"
                value={path}
                readOnly={Boolean(note)}
                onChange={(event) => setPath(event.target.value)}
                placeholder="Projects/Project name.md"
                required
              />
              <div className="company-preview-toggle">
                <label htmlFor="company-note-text">Markdown</label>
                <Button type="button" variant="ghost" onClick={() => setPreview((value) => !value)}>
                  {preview ? 'Edit' : 'Preview'}
                </Button>
              </div>
              {preview ? (
                <div className="company-note-preview">
                  <Markdown
                    skipHtml
                    components={{
                      a: ({ href, children }) => (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(event) => {
                            if (href && !/^[a-z][a-z0-9+.-]*:/i.test(href)) {
                              event.preventDefault();
                              followLink(href);
                            }
                          }}
                        >
                          {children}
                        </a>
                      ),
                      img: ({ alt }) => <span>{alt || 'Attachment'}</span>,
                    }}
                  >
                    {text.replace(
                      /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,
                      (_, target: string, label?: string) =>
                        `[${label ?? target}](#vault/${encodeURIComponent(target)})`,
                    )}
                  </Markdown>
                </div>
              ) : (
                <Textarea
                  id="company-note-text"
                  value={text}
                  onChange={(event) => {
                    setText(event.target.value);
                    setSaved(false);
                  }}
                  placeholder="Write company knowledge here. Link another note with [[Note name]]."
                />
              )}
              <div className="company-note-actions">
                <Button type="submit" disabled={busy || !path.trim()}>
                  {busy ? 'Saving…' : 'Save note'}
                </Button>
                <span role="status">{saved ? 'Saved' : dirty ? 'Unsaved changes' : ''}</span>
                {note && (
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={async () => {
                      if (await confirmation.ask(`Delete ${note.path}?`))
                        void run(async () => {
                          await api('/api/company-vault/note', {
                            method: 'DELETE',
                            body: JSON.stringify({ path: note.path, version: note.version }),
                          });
                          setNote(undefined);
                          setPath('');
                          setText('');
                          await refresh();
                        });
                    }}
                  >
                    Delete note
                  </Button>
                )}
              </div>
            </form>
          ) : (
            <div className="company-vault-empty">
              Select a note or create one to start collecting company knowledge.
            </div>
          )}
        </div>
      </div>
      {confirmation.dialog}
    </div>
  );
}

function VaultGraph({
  vault,
  selected,
  onSelect,
}: {
  vault: Vault;
  selected?: string;
  onSelect(entry: Entry): void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const connected = new Set([
    selected,
    ...vault.links.flatMap((link) =>
      link.source === selected || link.target === selected ? [link.source, link.target] : [],
    ),
  ]);
  const entries = vault.entries.filter((entry) => !selected || connected.has(entry.path));
  const positions = entries.map((entry, index) => ({
    entry,
    x: Math.cos(index * 2.39996) * Math.sqrt(index + 1) * 34,
    y: Math.sin(index * 2.39996) * Math.sqrt(index + 1) * 34,
  }));
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const draw = () => {
      const rect = element.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      element.width = rect.width * ratio;
      element.height = rect.height * ratio;
      const context = element.getContext('2d');
      if (!context) return;
      const color = getComputedStyle(element).color;
      context.scale(ratio, ratio);
      context.translate(rect.width / 2 + pan.x, rect.height / 2 + pan.y);
      context.scale(zoom, zoom);
      context.strokeStyle = color;
      context.globalAlpha = 0.24;
      const byPath = new Map(positions.map((point) => [point.entry.path, point]));
      for (const link of vault.links) {
        const a = byPath.get(link.source),
          b = byPath.get(link.target);
        if (a && b) {
          context.beginPath();
          context.moveTo(a.x, a.y);
          context.lineTo(b.x, b.y);
          context.stroke();
        }
      }
      context.globalAlpha = 1;
      for (const point of positions) {
        context.fillStyle = point.entry.path === selected ? '#ff91ac' : color;
        context.beginPath();
        context.arc(point.x, point.y, 5, 0, Math.PI * 2);
        context.fill();
        context.font = '11px sans-serif';
        context.fillText(point.entry.title, point.x + 9, point.y + 4);
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [vault, selected, zoom, pan]);
  return (
    <div className="company-graph">
      <div className="company-graph-controls">
        <Button
          variant="ghost"
          onClick={() => setZoom((value) => Math.min(4, value * 1.25))}
          aria-label="Zoom in"
        >
          +
        </Button>
        <Button
          variant="ghost"
          onClick={() => setZoom((value) => Math.max(0.25, value / 1.25))}
          aria-label="Zoom out"
        >
          −
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setPan({ x: 0, y: 0 });
            setZoom(1);
          }}
        >
          Reset view
        </Button>
      </div>
      <canvas
        ref={canvas}
        aria-label="Company knowledge graph. Drag to pan. Select a note from the adjacent list to open it."
        onPointerDown={(event) => {
          drag.current = { x: event.clientX, y: event.clientY, moved: false };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (!drag.current) return;
          const x = event.clientX - drag.current.x,
            y = event.clientY - drag.current.y;
          if (Math.hypot(x, y) > 2) drag.current.moved = true;
          setPan((value) => ({ x: value.x + x, y: value.y + y }));
          drag.current = { x: event.clientX, y: event.clientY, moved: drag.current.moved };
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onPointerUp={(event) => {
          const moved = drag.current?.moved;
          drag.current = null;
          event.currentTarget.releasePointerCapture(event.pointerId);
          if (moved) return;
          const rect = event.currentTarget.getBoundingClientRect();
          const x = (event.clientX - rect.left - rect.width / 2 - pan.x) / zoom,
            y = (event.clientY - rect.top - rect.height / 2 - pan.y) / zoom;
          const point = positions.find((item) => Math.hypot(item.x - x, item.y - y) < 18);
          if (point) onSelect(point.entry);
        }}
      />
      {!entries.length && <p>The graph will appear as you add notes and link them together.</p>}
      <p className="company-graph-help">
        Click a point to open its note. Links come from your notes.
      </p>
    </div>
  );
}
