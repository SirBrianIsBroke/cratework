import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  fields,
  type CatalogRecord,
  type Mapping,
  type ReviewRow,
  type Workspace,
} from '../shared/types';

const labels = {
  sku: 'SKU',
  artist: 'Artist',
  title: 'Release title',
  price: 'Price (USD)',
  stock: 'Stock',
};
const statuses = { staged: 'In review', applied: 'Applied', undone: 'Undone' };
const actionLabels = {
  add: 'New record',
  update: 'Update',
  unchanged: 'No change',
  invalid: 'Needs a fix',
};
const money = (cents: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
const date = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
function Mark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 32 32" fill="none">
      <path
        d="M3 11h26v18H3zM7 11V4h18v7M3 18h26M10 18v11M22 18v11"
        stroke="currentColor"
        strokeWidth="2.6"
      />
      <path d="M12 8h8" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}
function CrateArt() {
  return (
    <div className="crate-art" aria-hidden="true">
      <div className="sleeve sleeve-back">
        <span>LOW SEASON</span>
        <i />
      </div>
      <div className="sleeve sleeve-middle">
        <span>
          PARLOR
          <br />
          WEATHER
        </span>
        <b>✳</b>
      </div>
      <div className="sleeve sleeve-front">
        <span>
          PORCHLIGHT
          <br />
          ATLAS
        </span>
        <div className="vinyl">
          <i />
        </div>
        <small>SOMEWHERE, SLOWLY</small>
      </div>
      <div className="crate">
        <span>
          GOOD THINGS
          <br />
          <b>INCOMING.</b>
        </span>
        <i className="crate-slot" />
        <div className="crate-line" />
        <small>HANDLE WITH SOME FEELING. &nbsp; ↑ ↑</small>
      </div>
      <span className="art-note">SIDE A / THE ARRIVAL</span>
    </div>
  );
}

function CatalogEditor({
  record,
  busy,
  error,
  onSave,
  onClose,
}: {
  record: CatalogRecord;
  busy: boolean;
  error: string;
  onSave: (price: string, stock: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [price, setPrice] = useState((record.price / 100).toFixed(2));
  const [stock, setStock] = useState(String(record.stock));
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="editor-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      className="editor"
    >
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          onSave(price, stock);
        }}
      >
        <div className="editor-head">
          <p className="eyebrow">CATALOG / {record.sku}</p>
          <button
            type="button"
            className="close"
            aria-label="Close record editor"
            onClick={onClose}
            disabled={busy}
          >
            ×
          </button>
        </div>
        <h2 id="editor-title">A small adjustment.</h2>
        <p>
          {record.artist} · {record.title}
        </p>
        <div className="editor-fields">
          <label>
            Price in USD
            <input
              autoFocus
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              required
              maxLength={12}
            />
          </label>
          <label>
            Stock on hand
            <input
              inputMode="numeric"
              value={stock}
              onChange={(e) => setStock(e.target.value)}
              required
              maxLength={8}
            />
          </label>
        </div>
        <p className="editor-note">
          Saving a change creates a newer record version. An older import will not be allowed to
          undo over it.
        </p>
        {error && (
          <p role="alert" className="editor-error">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save catalog edit'} <span>↗</span>
        </button>
      </form>
    </dialog>
  );
}

export function App() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [view, setView] = useState<'imports' | 'catalog'>('imports');
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [filter, setFilter] = useState<'all' | ReviewRow['action']>('all');
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [editor, setEditor] = useState<CatalogRecord | null>(null);
  const activeId = useRef<string | undefined>(undefined);
  const requestVersion = useRef(0);
  const inFlight = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const desk = useRef<HTMLElement>(null);
  const batch = workspace?.batch;
  const dirty = !!batch && !!mapping && fields.some((f) => mapping[f] !== batch.mapping[f]);
  const stale = !!batch && batch.status === 'staged' && workspace?.revision !== batch.baseRevision;
  const locked = busy || !connected;

  const refresh = useCallback(async (id = activeId.current) => {
    const version = ++requestVersion.current;
    try {
      const response = await fetch(`/api/state${id ? `?batchId=${encodeURIComponent(id)}` : ''}`);
      if (!response.ok) throw new Error('Workspace unavailable');
      const data = (await response.json()) as Workspace;
      if (version !== requestVersion.current) return;
      activeId.current = data.batch?.id;
      setWorkspace(data);
      setConnected(true);
    } catch {
      if (version === requestVersion.current) setConnected(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    const check = () => {
      if (!inFlight.current) void refresh();
    };
    const poll = window.setInterval(check, 6000);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(poll);
      window.removeEventListener('focus', check);
    };
  }, [refresh]);
  useEffect(() => {
    setMapping(batch?.mapping ?? null);
    setFilter('all');
  }, [batch?.id, batch?.version]);

  const command = async (route: string, body: object | File, message: string) => {
    if (inFlight.current) return false;
    inFlight.current = true;
    requestVersion.current++;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const file = body instanceof File;
      const response = await fetch(`/api/${route}`, {
        method: 'POST',
        headers: file
          ? { 'Content-Type': 'text/csv', 'X-File-Name': encodeURIComponent(body.name) }
          : { 'Content-Type': 'application/json' },
        body: file ? body : JSON.stringify(body),
      });
      const result = (await response.json()) as {
        error?: string;
        batchId?: string;
        replayed?: boolean;
      };
      if (!response.ok) throw new Error(result.error ?? 'The request could not finish.');
      if (result.batchId) {
        activeId.current = result.batchId;
        setView('imports');
      }
      setNotice(result.replayed ? 'Same request. Same receipt. No extra work.' : message);
      await refresh();
      return true;
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : 'Connection interrupted. Refresh for the latest receipt before retrying.',
      );
      await refresh();
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const sample = async (kind: 'clean' | 'messy') => {
    if (
      await command(
        'samples',
        { kind },
        'Delivery received. The catalog is unchanged until you apply it.',
      )
    )
      desk.current?.scrollIntoView({ block: 'start' });
  };
  const upload = async (file: File) => {
    if (!file.size || file.size > 256 * 1024) {
      setError('Use a nonempty CSV of 256 KB or less.');
      return;
    }
    if (await command('imports', file, 'File received. Nothing has changed in the catalog.'))
      desk.current?.scrollIntoView({ block: 'start' });
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    if (!locked && event.dataTransfer.files[0]) void upload(event.dataTransfer.files[0]);
  };
  const selectBatch = async (id: string) => {
    if (locked) return;
    setNotice('');
    setError('');
    setView('imports');
    activeId.current = id;
    await refresh(id);
  };
  const showCatalog = () => {
    setView('catalog');
    desk.current?.scrollIntoView({ block: 'start' });
  };
  const reviewed = batch?.review.rows.filter((r) => filter === 'all' || r.action === filter) ?? [];
  const changed = batch ? batch.review.added + batch.review.updated : 0;

  return (
    <div className="shell">
      <a className="skip" href="#desk">
        Skip to the import desk
      </a>
      <header>
        <a className="brand" href="#" aria-label="Cratework home">
          <Mark />
          <strong>
            cratework<span>✳</span>
          </strong>
        </a>
        <nav aria-label="Main">
          <a href="#desk">The import desk</a>
          <a href="https://github.com/SirBrianIsBroke/cratework" target="_blank" rel="noreferrer">
            Source code <span>↗</span>
          </a>
        </nav>
        <span className="demo-badge">
          <i />
          <span className="badge-long">YOUR OWN DEMO WORKSPACE</span>
          <span className="badge-short">DEMO WORKSPACE</span>
        </span>
      </header>
      <main>
        <div className="intro">
          <p className="eyebrow">SIRBRIANS FORGE / NO. 011</p>
          <p>A little order. A lot of good records.</p>
        </div>
        <section className="hero">
          <div className="hero-copy">
            <span className="eyebrow">THE CATALOG IMPORT STUDIO</span>
            <h1>
              Good records.
              <br />
              <em>Clean imports.</em>
            </h1>
            <p>
              For the deliveries that don’t arrive perfectly.
              <br />
              Unpack the file. Catch the weird stuff.
              <br />
              Keep the catalog in a good place.
            </p>
            <a href="#desk" className="hero-link">
              Let’s open the crate <span>↗</span>
            </a>
          </div>
          <CrateArt />
        </section>
        <div className="manifest-strip">
          <span>
            <i>01</i> RECEIVE WITH CARE
          </span>
          <b>✳</b>
          <span>
            <i>02</i> REVIEW EVERY CHANGE
          </span>
          <b>✳</b>
          <span>
            <i>03</i> KEEP A WAY BACK
          </span>
        </div>
        <section className="desk" id="desk" ref={desk} aria-labelledby="desk-title">
          <div className="desk-heading">
            <div>
              <p className="eyebrow">STATIC RECORDS / BACK OFFICE</p>
              <h2 id="desk-title">The receiving desk.</h2>
            </div>
            <div className="connection">
              <i className={connected ? 'connected' : ''} />
              {connected ? 'Workspace connected' : 'Connecting to workspace'}
              <small>CATALOG REV. {String(workspace?.revision ?? 0).padStart(3, '0')}</small>
            </div>
          </div>
          <div
            className="tabs"
            role="tablist"
            aria-label="Workspace views"
            onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const next =
                event.key === 'Home'
                  ? 'imports'
                  : event.key === 'End'
                    ? 'catalog'
                    : view === 'imports'
                      ? 'catalog'
                      : 'imports';
              setView(next);
              document.getElementById(`${next}-tab`)?.focus();
            }}
          >
            <button
              role="tab"
              aria-selected={view === 'imports'}
              tabIndex={view === 'imports' ? 0 : -1}
              onClick={() => setView('imports')}
              aria-controls="imports-panel"
              id="imports-tab"
            >
              Import desk <span>{workspace?.batches.length ?? 0}</span>
            </button>
            <button
              role="tab"
              aria-selected={view === 'catalog'}
              tabIndex={view === 'catalog' ? 0 : -1}
              onClick={() => setView('catalog')}
              aria-controls="catalog-panel"
              id="catalog-tab"
            >
              Record catalog <span>{workspace?.catalog.length ?? 0}</span>
            </button>
            <p>Fictional records. Real data changes.</p>
          </div>
          {!workspace ? (
            <div className="opening">
              <h3>Opening your workspace…</h3>
              <button className="secondary" onClick={() => void refresh()}>
                Reconnect ↻
              </button>
            </div>
          ) : view === 'imports' ? (
            <div id="imports-panel" role="tabpanel" aria-labelledby="imports-tab">
              <div
                className={`delivery-bar ${dragging ? 'dragging' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={drop}
              >
                <div className="upload-icon">
                  <span>↑</span>
                </div>
                <div className="upload-copy">
                  <h3>{busy ? 'Working at the desk…' : 'A new delivery just landed.'}</h3>
                  <p>
                    Drop your CSV here, or{' '}
                    <button
                      className="inline-link"
                      disabled={locked}
                      onClick={() => fileInput.current?.click()}
                    >
                      browse files
                    </button>
                    .
                  </p>
                  <small>UTF-8 CSV · 256 KB max · 500 rows · first file per drop</small>
                </div>
                <input
                  ref={fileInput}
                  className="sr-only"
                  type="file"
                  accept=".csv,text/csv"
                  aria-label="Upload a supplier CSV"
                  disabled={locked}
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = '';
                    if (file) void upload(file);
                  }}
                />
                <div className="sample-actions">
                  <span>NO FILE? WE BROUGHT A COUPLE.</span>
                  <div>
                    <button
                      className="secondary"
                      disabled={locked}
                      onClick={() => void sample('clean')}
                    >
                      Try a clean delivery <span>↗</span>
                    </button>
                    <button
                      className="text-button"
                      disabled={locked}
                      onClick={() => void sample('messy')}
                    >
                      Give me the messy one
                    </button>
                  </div>
                </div>
              </div>
              {!batch ? (
                <div className="empty-desk">
                  <div className="empty-stamp">
                    READY
                    <br />
                    <em>when you are.</em>
                  </div>
                  <div>
                    <span className="eyebrow">NOTHING HAS BEEN IMPORTED YET</span>
                    <h3>
                      Every good collection
                      <br />
                      starts somewhere.
                    </h3>
                    <p>
                      Load the clean sample to walk through a delivery. Or try the messy one and see
                      what gets caught before it touches the catalog.
                    </p>
                  </div>
                  <div className="empty-list">
                    <span>01 &nbsp; Match the columns</span>
                    <span>02 &nbsp; Check the changes</span>
                    <span>03 &nbsp; Apply with a receipt</span>
                  </div>
                </div>
              ) : (
                <>
                  <div className="batch-heading">
                    <div className="file-title">
                      <span className="file-symbol">CSV</span>
                      <div>
                        <p className="eyebrow">CURRENT DELIVERY / {date(batch.at)}</p>
                        <h3>{batch.name}</h3>
                      </div>
                    </div>
                    <span className={`status ${batch.status}`}>{statuses[batch.status]}</span>
                  </div>
                  <div className="steps" aria-label="Import progress">
                    {['Received', 'Columns matched', 'Rows reviewed', 'Applied'].map((label, i) => (
                      <div
                        key={label}
                        className={
                          i === 0 ||
                          (i === 1 && !batch.review.missing.length) ||
                          (i === 2 && batch.review.ready) ||
                          (i === 3 && batch.status === 'applied')
                            ? 'complete'
                            : ''
                        }
                      >
                        <b>{String(i + 1).padStart(2, '0')}</b>
                        <span>{label}</span>
                        <i>{i === 3 && batch.status === 'undone' ? '↶' : '↗'}</i>
                      </div>
                    ))}
                  </div>
                  <div className="import-layout">
                    <div className="review-main">
                      <section className="mapping-panel">
                        <div className="panel-title">
                          <div>
                            <p className="eyebrow">01 / MAKE THE CONNECTIONS</p>
                            <h3>Different names. Same record.</h3>
                          </div>
                          <span>{batch.headers.length} source columns</span>
                        </div>
                        <div className="mapping-grid">
                          {fields.map((field) => (
                            <label key={field}>
                              <span>{labels[field]}</span>
                              <select
                                aria-label={`Source column for ${labels[field]}`}
                                disabled={locked || batch.status !== 'staged'}
                                value={mapping?.[field] ?? ''}
                                onChange={(e) =>
                                  setMapping((current) =>
                                    current
                                      ? {
                                          ...current,
                                          [field]:
                                            e.target.value === '' ? null : Number(e.target.value),
                                        }
                                      : current,
                                  )
                                }
                              >
                                <option value="">Choose a column</option>
                                {batch.headers.map((header, i) => (
                                  <option key={header} value={i}>
                                    {header}
                                  </option>
                                ))}
                              </select>
                            </label>
                          ))}
                        </div>
                        <div className="mapping-footer">
                          <p>
                            {dirty
                              ? 'Column mapping changed. Run the review to refresh the preview.'
                              : batch.review.missing.length
                                ? 'Required fields are missing a source column.'
                                : 'Matched automatically where the headers are recognizable. Check before applying.'}
                          </p>
                          <button
                            className="text-button"
                            disabled={locked || batch.status !== 'staged' || !mapping}
                            onClick={() =>
                              void command(
                                `imports/${batch.id}/preview`,
                                { mapping, version: batch.version },
                                'Review refreshed against the current catalog.',
                              )
                            }
                          >
                            Run review again <span>↻</span>
                          </button>
                        </div>
                      </section>
                      <section className="review-panel">
                        <div className="panel-title">
                          <div>
                            <p className="eyebrow">02 / NOTHING HIDING IN THE SMALL PRINT</p>
                            <h3>
                              {batch.status === 'staged'
                                ? 'Here’s what would change.'
                                : batch.status === 'applied'
                                  ? 'Here’s what changed.'
                                  : 'The original change set.'}
                            </h3>
                          </div>
                          <span>
                            {batch.count} {batch.count === 1 ? 'row' : 'rows'}
                          </span>
                        </div>
                        <div className="filters" aria-label="Filter review rows">
                          {(['all', 'add', 'update', 'invalid', 'unchanged'] as const).map(
                            (value) => (
                              <button
                                key={value}
                                className={filter === value ? 'active' : ''}
                                aria-pressed={filter === value}
                                onClick={() => setFilter(value)}
                              >
                                {value === 'all'
                                  ? 'All rows'
                                  : value === 'add'
                                    ? 'New'
                                    : value === 'update'
                                      ? 'Updates'
                                      : value === 'invalid'
                                        ? 'Issues'
                                        : 'Unchanged'}{' '}
                                <span>
                                  {value === 'all'
                                    ? batch.count
                                    : batch.review[
                                        value === 'add'
                                          ? 'added'
                                          : value === 'update'
                                            ? 'updated'
                                            : value
                                      ]}
                                </span>
                              </button>
                            ),
                          )}
                        </div>
                        {(dirty || stale) && (
                          <div className="review-warning">
                            {dirty
                              ? 'This table shows the previous mapping. Run the review again.'
                              : 'The catalog moved on. Run the review again before applying this delivery.'}
                          </div>
                        )}
                        <p className="table-hint">Swipe or scroll ↔ to inspect every field.</p>
                        <div
                          className="table-scroll"
                          role="region"
                          aria-label="Delivery row review"
                          tabIndex={0}
                        >
                          <table className="review-table">
                            <thead>
                              <tr>
                                <th>Row / SKU</th>
                                <th>Record</th>
                                <th>Price / stock</th>
                                <th>Decision</th>
                              </tr>
                            </thead>
                            <tbody>
                              {reviewed.map((row) => (
                                <tr
                                  key={row.number}
                                  className={row.action === 'invalid' ? 'invalid-row' : ''}
                                >
                                  <td>
                                    <small>ROW {String(row.number).padStart(2, '0')}</small>
                                    <strong>{row.values.sku || 'Missing SKU'}</strong>
                                  </td>
                                  <td>
                                    <strong>{row.values.title || 'Untitled record'}</strong>
                                    {row.changed.includes('title') && row.before && (
                                      <span className="old-value">Was: {row.before.title}</span>
                                    )}
                                    <span>{row.values.artist || 'Artist missing'}</span>
                                    {row.changed.includes('artist') && row.before && (
                                      <span className="old-value">Was: {row.before.artist}</span>
                                    )}
                                    {row.issues.length > 0 && (
                                      <ul className="row-issues">
                                        {row.issues.map((issue, i) => (
                                          <li key={i}>
                                            <b>{labels[issue.field]}:</b> {issue.message}
                                          </li>
                                        ))}
                                      </ul>
                                    )}
                                  </td>
                                  <td>
                                    <div className="value-change">
                                      {row.changed.includes('price') && row.before && (
                                        <del>{money(row.before.price)}</del>
                                      )}
                                      <strong>
                                        {row.after
                                          ? money(row.after.price)
                                          : row.values.price || '—'}
                                      </strong>
                                    </div>
                                    <span>
                                      {row.changed.includes('stock') && row.before && (
                                        <del>{row.before.stock} → </del>
                                      )}
                                      {row.values.stock || '—'} in stock
                                    </span>
                                  </td>
                                  <td>
                                    <span className={`decision ${row.action}`}>
                                      {actionLabels[row.action]}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {!reviewed.length && (
                            <p className="empty-filter">
                              Nothing in this lane. A nice problem to have.
                            </p>
                          )}
                        </div>
                      </section>
                    </div>
                    <aside className="receipt-panel">
                      <div className="receipt-top">
                        <span className="eyebrow">DELIVERY RECEIPT</span>
                        <span>↙</span>
                      </div>
                      <h3>
                        {batch.status === 'applied'
                          ? 'On the shelves.'
                          : batch.status === 'undone'
                            ? 'Back as it was.'
                            : batch.review.ready
                              ? 'Looking good.'
                              : 'Not quite yet.'}
                      </h3>
                      <p>
                        {batch.status === 'applied'
                          ? 'Applied as one transaction. The receipt is yours to keep.'
                          : batch.status === 'undone'
                            ? 'The import was reversed without overwriting newer records.'
                            : batch.review.ready
                              ? 'A clean delivery. Give it one more look before it hits the catalog.'
                              : 'A little friction now beats a broken catalog later.'}
                      </p>
                      <dl>
                        <div>
                          <dt>New records</dt>
                          <dd>{batch.review.added}</dd>
                        </div>
                        <div>
                          <dt>Existing updates</dt>
                          <dd>{batch.review.updated}</dd>
                        </div>
                        <div>
                          <dt>Already matching</dt>
                          <dd>{batch.review.unchanged}</dd>
                        </div>
                        <div className={batch.review.invalid ? 'has-issues' : ''}>
                          <dt>Rows needing a fix</dt>
                          <dd>{batch.review.invalid}</dd>
                        </div>
                      </dl>
                      <div className="receipt-total">
                        <span>CATALOG CHANGES</span>
                        <strong>{changed.toString().padStart(2, '0')}</strong>
                      </div>
                      {batch.status === 'staged' ? (
                        <>
                          <button
                            className="primary"
                            disabled={locked || !batch.review.ready || dirty || stale}
                            onClick={() =>
                              void command(
                                `imports/${batch.id}/commit`,
                                { previewToken: batch.previewToken },
                                'Delivery applied. Every change and the receipt committed together.',
                              )
                            }
                          >
                            {busy ? 'Working…' : 'Apply this delivery'} <span>↗</span>
                          </button>
                          <small className="receipt-note">
                            {batch.review.invalid
                              ? 'Fix the source CSV and upload it again. No rows will be silently skipped.'
                              : dirty || stale
                                ? 'Run the review again to get a current preview.'
                                : 'All rows pass together, or nothing changes.'}
                          </small>
                        </>
                      ) : batch.status === 'applied' ? (
                        <>
                          <button className="primary" disabled={locked} onClick={showCatalog}>
                            See the catalog <span>↗</span>
                          </button>
                          <button
                            className="text-button undo"
                            disabled={locked}
                            onClick={() =>
                              void command(
                                `imports/${batch.id}/undo`,
                                { receiptId: batch.receipt!.id },
                                'Import undone. Earlier values restored; added records removed.',
                              )
                            }
                          >
                            Undo this import ↶
                          </button>
                          <button
                            className="text-button"
                            disabled={locked}
                            onClick={() =>
                              void command(
                                `imports/${batch.id}/commit`,
                                { previewToken: batch.previewToken },
                                'Receipt recovered.',
                              )
                            }
                          >
                            Replay apply request ↻
                          </button>
                        </>
                      ) : (
                        <button className="secondary" onClick={showCatalog}>
                          Check the catalog <span>↗</span>
                        </button>
                      )}
                      <div className="receipt-id">
                        <span>{batch.receipt ? 'RECEIPT ID' : 'FILE FINGERPRINT / SHA-256'}</span>
                        <code title={batch.receipt?.id ?? batch.hash}>
                          {(batch.receipt?.id ?? batch.hash).slice(0, 18)}
                        </code>
                        <span>
                          REVIEWED AT CATALOG REV. {String(batch.baseRevision).padStart(3, '0')}
                        </span>
                        {batch.receipt && (
                          <span>
                            APPLIED AT REV. {String(batch.receipt.revision).padStart(3, '0')} /{' '}
                            {date(batch.receipt.at)}
                          </span>
                        )}
                        {batch.undoneAt && <span>UNDONE / {date(batch.undoneAt)}</span>}
                      </div>
                      <p className="safety-note">
                        <b>A way back, not a wrecking ball.</b> Undo checks every affected record
                        for newer edits. One conflict stops the whole reversal.
                      </p>
                    </aside>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div
              id="catalog-panel"
              role="tabpanel"
              aria-labelledby="catalog-tab"
              className="catalog-panel"
            >
              <div className="panel-title">
                <div>
                  <p className="eyebrow">SIDE B / ON THE SHELVES</p>
                  <h3>A collection worth keeping.</h3>
                </div>
                <p>{workspace.catalog.reduce((sum, r) => sum + r.stock, 0)} copies on hand</p>
              </div>
              <p className="catalog-intro">
                Edit a price or quantity to create a newer record version. Then try undoing an
                import that touched it. The guard should hold.
              </p>
              <p className="table-hint">Swipe or scroll ↔ for prices, stock, and editing.</p>
              <div className="table-scroll" tabIndex={0} role="region" aria-label="Record catalog">
                <table className="catalog-table">
                  <thead>
                    <tr>
                      <th>Release</th>
                      <th>SKU</th>
                      <th>Price</th>
                      <th>Stock</th>
                      <th>Version</th>
                      <th>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {workspace.catalog.map((record, i) => (
                      <tr key={record.sku}>
                        <td>
                          <div className="record-info">
                            <span className={`mini-record color-${i % 4}`} aria-hidden="true">
                              <i />
                            </span>
                            <div>
                              <strong>{record.title}</strong>
                              <span>{record.artist}</span>
                            </div>
                          </div>
                        </td>
                        <td className="mono">{record.sku}</td>
                        <td>{money(record.price)}</td>
                        <td>{record.stock}</td>
                        <td className="mono">v{record.version}</td>
                        <td>
                          <button
                            className="secondary small"
                            aria-label={`Edit ${record.sku}`}
                            disabled={locked}
                            onClick={() => {
                              setError('');
                              setEditor(record);
                            }}
                          >
                            Edit <span>↗</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          <div className="messages" aria-live="polite" aria-atomic="true">
            {notice && <p className="notice">✓ {notice}</p>}
            {error && !editor && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {!connected && workspace && (
              <p className="error">
                Connection paused. Changes are disabled until the workspace reconnects.
              </p>
            )}
          </div>
          {!!workspace?.batches.length && (
            <section className="history">
              <div>
                <p className="eyebrow">THE PAPER TRAIL</p>
                <h3>Every delivery has a story.</h3>
              </div>
              <div className="history-list">
                {workspace.batches.map((item) => (
                  <button
                    disabled={locked}
                    key={item.id}
                    className={batch?.id === item.id ? 'selected' : ''}
                    onClick={() => void selectBatch(item.id)}
                  >
                    <span className="history-file">↳</span>
                    <span>
                      <strong>{item.name}</strong>
                      <small>
                        {date(item.at)} · {item.count} {item.count === 1 ? 'row' : 'rows'}
                      </small>
                    </span>
                    <span className={`status ${item.status}`}>{statuses[item.status]}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </section>
        <section className="principles">
          <div>
            <span className="eyebrow">BUILT FOR THE PART THAT GETS MESSY.</span>
            <h2>
              Trust the process.
              <br />
              <em>Check the receipt.</em>
            </h2>
          </div>
          <article>
            <span>01 / PREVIEW FIRST</span>
            <h3>A file isn’t permission.</h3>
            <p>
              Column mapping, row validation, and before-and-after values. Everything is staged
              before the catalog changes.
            </p>
          </article>
          <article>
            <span>02 / ONE TRANSACTION</span>
            <h3>No half-unpacked crates.</h3>
            <p>
              The catalog changes and the receipt commit together. Retrying an applied request
              returns the same receipt.
            </p>
          </article>
          <article>
            <span>03 / PROTECT WHAT’S NEWER</span>
            <h3>Undo with some respect.</h3>
            <p>
              Version checks keep an old import from erasing a newer edit. A conflict leaves the
              entire catalog alone.
            </p>
          </article>
        </section>
      </main>
      <footer>
        <a className="brand" href="#">
          <Mark />
          <strong>cratework</strong>
        </a>
        <p>
          Built by{' '}
          <a href="https://www.brianbuitrago.com/" target="_blank" rel="noreferrer">
            Brian Buitrago ↗
          </a>
          <br />A public reference app. A fictional record shop.
        </p>
        <span className="eyebrow">GOOD DATA. GOOD COMPANY.</span>
      </footer>
      {editor && (
        <CatalogEditor
          record={editor}
          busy={busy}
          error={error}
          onClose={() => setEditor(null)}
          onSave={(price, stock) =>
            void (async () => {
              if (
                await command(
                  `catalog/${editor.sku}`,
                  { price, stock, version: editor.version },
                  'Catalog updated. This newer version is protected from older imports.',
                )
              )
                setEditor(null);
            })()
          }
        />
      )}
    </div>
  );
}
