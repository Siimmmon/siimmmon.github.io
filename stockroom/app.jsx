import React from 'react';
import { createRoot } from 'react-dom/client';
import { demoApi } from './sample-data.js';

const { useEffect, useRef, useState } = React;

const units = [['pieces', 'Pieces'], ['box', 'Boxes'], ['carton', 'Cartons']];
const pages = [['stock', 'Current stock'], ['update', 'Update stock'], ['history', 'Stock history'], ['catalog', 'Items and types'], ['accounts', 'User accounts']].filter(([page]) => !DEMO || page !== 'accounts');
const zone = 'Asia/Singapore';
const clock = new Intl.DateTimeFormat('en-SG', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone });
const calendar = new Intl.DateTimeFormat('en', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone });

async function api(path, method = 'GET', payload) {
  if (DEMO) return demoApi(path, method, payload);
  const options = { method, credentials: 'same-origin', cache: 'no-store', redirect: 'error' };
  if (method !== 'GET') {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(payload);
  }
  const response = await fetch('/api/' + path, options);
  if (!response.ok) {
    const error = new Error('HTTP ' + response.status);
    error.status = response.status;
    throw error;
  }
  if (method === 'GET') return response.json();
}

function errorText(error, action) {
  if (DEMO && error.demoMessage) return error.demoMessage;
  if (error.status === 403) return 'Access denied. Your account cannot perform this action.';
  if (error.status) return `${action} (HTTP ${error.status}).`;
  return `${action}. Check the connection and try again.`;
}

function Brand() {
  return <div className="brand"><span aria-hidden="true">▤</span>StockRoom Manager</div>;
}

function Notice({ error, children }) {
  return children ? <p className={error ? 'notice error' : 'notice success'} role={error ? 'alert' : 'status'}>{children}</p> : null;
}

function Field({ id, label, hint, children, ...props }) {
  const description = hint ? id + '-hint' : undefined;
  return <div className="field"><label htmlFor={id}>{label}</label>{children ? React.cloneElement(children, { id, 'aria-describedby': description }) : <input id={id} aria-describedby={description} {...props} />}{hint && <small id={description}>{hint}</small>}</div>;
}

function App() {
  const [view, setView] = useState('loading');
  const [user, setUser] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [identityRetry, setIdentityRetry] = useState(false);
  const lock = useRef(false);

  function endSession(message) {
    setUser(null);
    setError('');
    setNotice(message);
    setView('login');
  }

  async function verifyIdentity() {
    try {
      const identity = await api('me');
      if (typeof identity?.name !== 'string' || !['Admin', 'Staff'].includes(identity.role)) throw new Error('Invalid identity response');
      setUser(identity);
      setView('dashboard');
    } catch (failure) {
      if (failure.status === 401) {
        endSession('');
      } else {
        setIdentityRetry(true);
        setError(errorText(failure, 'Could not verify your session'));
        setView('retry');
      }
    }
  }

  async function start(identityOnly = false) {
    if (lock.current) return;
    lock.current = true;
    setView('loading');
    setError('');
    try {
      if (!identityOnly) {
        const setup = await api('setup');
        if (typeof setup?.needed !== 'boolean') throw new Error('Invalid setup response');
        if (setup.needed) {
          setView('setup');
          return;
        }
      }
      await verifyIdentity();
    } catch (failure) {
      setIdentityRetry(false);
      setError(errorText(failure, 'Could not check setup'));
      setView('retry');
    } finally {
      lock.current = false;
    }
  }

  useEffect(() => { start(); }, []);

  async function submit(event) {
    event.preventDefault();
    if (lock.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const setup = view === 'setup';
    const name = fields.get('name').trim();
    const password = fields.get('password');
    const code = fields.get('code');
    setError('');
    setNotice('');
    if (!name || (setup && !code.trim())) {
      setError(name ? 'Enter the setup code.' : 'Enter a username.');
      return;
    }
    if (password.length < 12) {
      setError('Use at least 12 characters for the password.');
      return;
    }
    lock.current = true;
    setBusy(true);
    try {
      await api(setup ? 'setup' : 'login', 'POST', setup ? { name, password, code } : { name, password });
      form.reset();
      if (setup) endSession('Admin account created. Sign in to continue.');
      else await verifyIdentity();
    } catch (failure) {
      if (setup) {
        const state = await api('setup').catch(() => null);
        if (state?.needed === false) endSession('Admin setup is complete. Sign in to continue.');
        else setError(errorText(failure, 'Could not create the Admin account'));
      } else {
        form.elements.namedItem('password').value = '';
        setError(failure.status === 401 ? 'Invalid username or password.' : errorText(failure, 'Could not sign in'));
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  if (view === 'dashboard' && user) return <Dashboard user={user} endSession={endSession} />;
  const setup = view === 'setup';
  const prefix = setup ? 'setup' : 'sign-in';
  return <div className="stock auth"><Brand /><main className="panel auth-card">
    <h1>{setup ? 'Create the first Admin account' : view === 'login' ? 'Sign in' : view === 'retry' ? 'Connection recovery' : 'Connecting to inventory'}</h1>
    {setup && <p>Use this account to manage Staff accounts and inventory.</p>}
    <Notice>{notice}</Notice><Notice error>{error}</Notice>
    {view === 'loading' && <p role="status">Checking setup and session…</p>}
    {view === 'retry' && <button id="app-retry" onClick={() => start(identityRetry)}>Retry</button>}
    {(setup || view === 'login') && <form key={view} id={prefix + '-form'} onSubmit={submit}><fieldset disabled={busy} className="stack">
      <Field id={prefix + '-username'} label="Username" name="name" autoComplete="username" required />
      <Field id={prefix + '-password'} label="Password" name="password" type="password" minLength={12} autoComplete={setup ? 'new-password' : 'current-password'} required hint={setup ? 'Use at least 12 characters.' : undefined} />
      {setup && <Field id="setup-code" label="Setup code" name="code" type="password" autoComplete="off" hint="Enter the code provided for this installation." required />}
      <button className="primary" id={setup ? 'setup-save' : 'sign-in-submit'}>{setup ? (busy ? 'Creating Admin account…' : 'Create Admin account') : (busy ? 'Signing in…' : 'Sign in')}</button>
    </fieldset></form>}
  </main></div>;
}

function useList(path, request) {
  const [state, setState] = useState({ data: null, loading: true, error: '' });
  const sequence = useRef(0);

  async function load() {
    const generation = ++sequence.current;
    setState(old => ({ ...old, loading: true, error: '' }));
    try {
      const data = await request(path);
      if (!Array.isArray(data)) throw new Error('Invalid list response');
      if (sequence.current === generation) setState({ data, loading: false, error: '' });
    } catch (failure) {
      if (sequence.current === generation) setState(old => ({ data: failure.status === 403 ? null : old.data, loading: false, error: errorText(failure, 'Could not load ' + (path === 'items' ? 'stock balances' : path)) }));
    }
  }

  useEffect(() => {
    load();
    return () => { sequence.current++; };
  }, [path]);
  return { ...state, load };
}

function Loading({ list, id, retry = 'Retry' }) {
  return <>{list.loading && <p role="status">Loading…</p>}{list.error && <div className="feedback"><Notice error>{list.error}</Notice><button type="button" id={id} onClick={list.load}>{retry}</button></div>}</>;
}

function useWrite(request, operationLock, setBusy) {
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  function clear() { setError(''); setNotice(''); }

  async function save(path, method, body, confirmed, unconfirmed) {
    if (operationLock.current) return;
    operationLock.current = true;
    setBusy(true);
    clear();
    try {
      await request(path, method, body);
      await confirmed(setNotice);
    } catch (failure) {
      if (!failure.status || failure.status >= 500) {
        if (unconfirmed) unconfirmed();
        else setError('Could not confirm the save. Refresh the list and check for the change before trying again.');
      } else {
        setError(errorText(failure, 'Could not save'));
      }
    } finally {
      operationLock.current = false;
      setBusy(false);
    }
  }
  return { error, notice, setError, clear, save };
}

function Dashboard({ user, endSession }) {
  const admin = user.role === 'Admin';
  const home = admin ? 'stock' : 'update';
  const [route, setRoute] = useState(() => location.hash.slice(1) || home);
  const [preferred, setPreferred] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const operationLock = useRef(false);
  const alive = useRef(true);
  const main = useRef(null);
  const page = pages.some(([key]) => key === route) && (admin || route === 'update') ? route : 'denied';

  useEffect(() => {
    alive.current = true;
    function change() {
      if (operationLock.current) {
        window.history.replaceState(null, '', '#' + route);
        return;
      }
      const next = location.hash.slice(1) || home;
      if (next !== route) setPreferred('');
      setRoute(next);
    }
    window.addEventListener('hashchange', change);
    return () => { alive.current = false; window.removeEventListener('hashchange', change); };
  }, [home, route]);
  useEffect(() => { main.current?.querySelector('h1')?.focus(); }, [page]);

  async function request(path, method, body) {
    try {
      return await api(path, method, body);
    } catch (failure) {
      if (failure.status === 401 && alive.current) {
        alive.current = false;
        endSession('Your session ended. Please sign in again.');
      }
      throw failure;
    }
  }

  function go(next, item = '') {
    if (operationLock.current) return;
    setPreferred(String(item));
    if (route !== next) window.history.pushState(null, '', '#' + next);
    setRoute(next);
  }

  async function logout() {
    if (operationLock.current) return;
    operationLock.current = true;
    setBusy(true);
    setLogoutError('');
    try {
      await request('logout', 'POST', {});
      alive.current = false;
      window.history.replaceState(null, '', location.pathname + location.search);
      endSession('Signed out.');
    } catch (failure) {
      if (failure.status !== 401) setLogoutError(errorText(failure, 'Could not confirm sign-out'));
    } finally {
      operationLock.current = false;
      setBusy(false);
    }
  }

  const screenProps = { request, go, busy, operationLock, setBusy };
  return <div className="stock shell" id="stock-dashboard">
    <aside className="rail"><Brand /><nav aria-label="Main navigation">
      {pages.filter(([key]) => admin || key === 'update').map(([key, label]) => <button type="button" id={'nav-' + key} key={key} disabled={busy} aria-current={page === key ? 'page' : undefined} onClick={() => go(key)}>{label}</button>)}
    </nav></aside>
    <div className="workspace"><header className="top">{DEMO ? <>
      <a href="../#work" style={{color:'var(--green)',fontWeight:650,marginRight:'auto'}}>← Portfolio</a>
      <span>Sample inventory · Changes reset on reload</span>
      <button type="button" onClick={() => { window.history.replaceState(null, '', location.pathname); location.reload(); }}>Reset demo</button>
    </> : <><span id="signed-in-as">{user.name} <span className="pill">{user.role}</span></span><button id="sign-out" disabled={busy} onClick={logout}>Sign out</button><Notice error>{logoutError}</Notice></>}</header>
      <main className="page" ref={main} id={'page-' + page}>
        {page === 'stock' && <CurrentStock {...screenProps} />}
        {page === 'update' && <UpdateStock key={preferred} {...screenProps} preferred={preferred} admin={admin} uncertain={uncertain} setUncertain={setUncertain} />}
        {page === 'history' && <StockHistory {...screenProps} />}
        {page === 'catalog' && <Catalog {...screenProps} />}
        {page === 'accounts' && <Accounts {...screenProps} />}
        {page === 'denied' && <section className="panel"><h1 tabIndex={-1}>Access denied</h1><Notice error>Your account cannot open this page.</Notice><button className="primary" onClick={() => go(home)}>Back to {admin ? 'Current stock' : 'Update stock'}</button></section>}
      </main>
    </div>
  </div>;
}

function Heading({ title, description, children }) {
  return <div className="heading"><div><h1 tabIndex={-1}>{title}</h1>{description && <p className="muted">{description}</p>}</div>{children}</div>;
}

function Table({ id, label, columns, numeric = [], children }) {
  return <div className="scroll" id={id} tabIndex={0} role="region" aria-label={label}><table><thead><tr>{columns.map((column, index) => <th key={column} scope="col" className={numeric.includes(index) ? 'num' : undefined}>{column}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
}

function itemLabel(item) { return `${item.name} · ${item.type}`; }
function matches(item, query) { return [item.name, item.type].some(value => String(value).toLowerCase().includes(query.trim().toLowerCase())); }
function itemOptions(items) { return items.map(item => <option key={item.id} value={String(item.id)}>{itemLabel(item)}</option>); }

function CurrentStock({ request, go }) {
  const stock = useList('items', request);
  const [search, setSearch] = useState('');
  const items = (stock.data || []).filter(item => matches(item, search));
  return <><Heading title="Current stock" description="On-hand quantities by item and unit."><div className="actions"><button id="refresh-stock" disabled={stock.loading} onClick={stock.load}>Refresh balances</button><button id="open-stock-update" className="primary" onClick={() => go('update')}>Update stock</button></div></Heading>
    <section className="panel flush" aria-label="Inventory"><div className="bar"><Field id="stock-search" label="Search by item name or type" type="search" value={search} onChange={event => setSearch(event.target.value)} />{stock.data && !stock.error && <span className="muted" role="status">{items.length} {items.length === 1 ? 'item' : 'items'}</span>}</div>
      {(stock.loading || stock.error) && <div className="inset"><Loading list={stock} id="stock-retry" /></div>}
      {stock.data && !stock.error && (items.length ? <Table id="stock-table" label="Stock balances" columns={['Item', 'Type', ...units.map(([, label]) => label), 'Action']} numeric={[2, 3, 4, 5]}>{items.map(item => <tr key={item.id}><th scope="row">{item.name}</th><td>{item.type}</td>{units.map(([key]) => <td className="num" key={key}>{item.balances[key]}</td>)}<td className="num"><button id={'adjust-item-' + item.id} aria-label={'Adjust stock for ' + itemLabel(item)} onClick={() => go('update', item.id)}>Adjust stock</button></td></tr>)}</Table> : <div className="inset actions">{stock.data.length ? <><p>No items match your search.</p><button id="clear-stock-search" onClick={() => setSearch('')}>Clear search</button></> : <><p>No items are registered yet.</p><button id="open-stock-catalog" onClick={() => go('catalog')}>Items and types</button></>}</div>)}
    </section></>;
}

function UpdateStock({ request, go, preferred, admin, busy, operationLock, setBusy, uncertain, setUncertain }) {
  const stock = useList('items', request);
  const write = useWrite(request, operationLock, setBusy);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(preferred);
  const [unit, setUnit] = useState('');
  const all = stock.data || [];
  const item = all.find(entry => String(entry.id) === selected);
  const filtered = all.filter(entry => matches(entry, search));
  const options = item && !filtered.includes(item) ? [item, ...filtered] : filtered;
  const blocked = busy || stock.loading || Boolean(stock.error) || uncertain;

  function submit(event) {
    event.preventDefault();
    if (blocked || !item) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const raw = fields.get('quantity');
    const quantity = Number(raw);
    const change = fields.get('change');
    if (!/^[0-9]+$/.test(raw) || !Number.isSafeInteger(quantity) || quantity < 1) {
      write.setError('Enter a positive whole quantity.');
      return;
    }
    if (!units.some(([key]) => key === unit) || !['add', 'reduce'].includes(change)) {
      write.setError('Choose a change and unit.');
      return;
    }
    write.save('adjustments', 'POST', { itemId: item.id, unit, delta: change === 'add' ? quantity : -quantity, note: fields.get('note').trim() }, async confirm => {
      form.elements.namedItem('quantity').value = '';
      form.elements.namedItem('note').value = '';
      confirm('Stock update saved.');
      await stock.load();
    }, () => { setUncertain(true); stock.load(); });
  }

  return <><Heading title="Update stock" description="Record an addition or reduction for one unit at a time."><button id="refresh-balances" disabled={busy || stock.loading} onClick={stock.load}>Refresh balances</button></Heading>
    <Notice>{write.notice}</Notice>{write.notice && stock.error && <Notice error>Update saved. Could not refresh balances.</Notice>}
    {uncertain && <section className="panel feedback"><Notice error>Could not confirm the stock update. Verify the movement in history or with an Admin before submitting again.</Notice><button id="acknowledge-update" type="button" disabled={busy} onClick={() => setUncertain(false)}>I checked the movement</button></section>}
    <form className="adjust" id="stock-update-form" onSubmit={submit}>
      <section className="panel item"><h2>Item</h2><Loading list={stock} id="item-list-retry" retry="Retry item list" />
        {stock.data && !stock.error && !all.length && <div className="stack"><p>No items are registered yet. {admin ? 'Create an item to record stock.' : 'Ask an Admin to register an item.'}</p>{admin && <button type="button" id="update-open-catalog" onClick={() => go('catalog')}>Items and types</button>}</div>}
        <Field id="update-item-search" label="Find by name or type" type="search" value={search} disabled={busy} onChange={event => setSearch(event.target.value)} />
        {all.length > 0 && !filtered.length && <div className="actions"><p>No items match your search.</p><button type="button" id="clear-update-search" disabled={busy} onClick={() => setSearch('')}>Clear search</button></div>}
        <Field id="update-item" label="Item name and type"><select required value={item ? selected : ''} disabled={busy || Boolean(stock.error) || !options.length} onChange={event => setSelected(event.target.value)}><option value="">Choose an item</option>{itemOptions(options)}</select></Field>
      </section>
      <section className="panel balance"><h2>{stock.error || stock.loading ? 'Last loaded balance' : 'Current balance'}</h2>{item ? <><p>{item.name}</p><dl className="counts">{units.map(([key, label]) => <div key={key} className={key === unit ? 'selected' : undefined}><dt>{label}</dt><dd>{item.balances[key]}</dd></div>)}</dl></> : <p>Choose an item to view its balances.</p>}</section>
      <section className="panel movement"><h2>Movement details</h2><fieldset className="stack" disabled={busy}><legend className="sr-only">Stock movement</legend><div className="fields movement-fields">
        <Field id="update-action" label="Change"><select name="change" defaultValue="" required><option value="">Choose a change</option><option value="add">Add</option><option value="reduce">Reduce</option></select></Field>
        <Field id="update-unit" label="Unit"><select name="unit" required value={unit} onChange={event => setUnit(event.target.value)}><option value="">Choose a unit</option>{units.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
        <Field id="update-quantity" label="Quantity" name="quantity" inputMode="numeric" pattern="[0-9]+" required />
      </div><Field id="update-note" label="Note (optional)"><textarea name="note" rows={2} /></Field><Notice error>{write.error}</Notice><div className="actions"><button className="primary" id="save-update" disabled={blocked || !item}>{busy ? 'Saving update…' : 'Save update'}</button></div></fieldset></section>
    </form></>;
}

function singaporeDate(date) {
  const parts = calendar.formatToParts(date);
  return ['year', 'month', 'day'].map(key => parts.find(part => part.type === key).value).join('-');
}

function StockHistory({ request }) {
  const stock = useList('items', request);
  const history = useList('history', request);
  const [item, setItem] = useState('');
  const [from, setFrom] = useState('');
  const [through, setThrough] = useState('');
  const invalid = Boolean(from && through && through < from);
  const items = stock.error ? [] : stock.data || [];
  const rows = (history.data || []).map(entry => ({ entry, date: new Date(entry.at) })).filter(({ entry, date }) => {
    if (item && String(entry.itemId) !== item) return false;
    if (!from && !through) return true;
    if (!Number.isFinite(date.getTime())) return false;
    const day = singaporeDate(date);
    return (!from || day >= from) && (!through || day <= through);
  }).sort((a, b) => (Number(b.date) || 0) - (Number(a.date) || 0));

  return <><Heading title="Stock history" description="Times shown in Singapore time (UTC+08:00)."><button id="refresh-history" disabled={history.loading} onClick={history.load}>Refresh history</button></Heading>
    <section className="panel flush" aria-label="Stock movements"><div className="bar filters">
      <Field id="history-item" label="Item"><select value={item} onChange={event => setItem(event.target.value)}><option value="">All items</option>{item && !items.some(entry => String(entry.id) === item) && <option value={item}>Previously selected item</option>}{itemOptions(items)}</select></Field>
      <Field id="history-from" label="From" type="date" value={from} onChange={event => setFrom(event.target.value)} />
      <Field id="history-to" label="Through" type="date" value={through} aria-invalid={invalid || undefined} hint={invalid ? 'Choose a date on or after From.' : undefined} onChange={event => setThrough(event.target.value)} />
      <button id="clear-history-filters" onClick={() => { setItem(''); setFrom(''); setThrough(''); }}>Clear filters</button>
    </div>
    {(stock.error || stock.loading) && <div className="inset"><Loading list={stock} id="history-item-retry" retry="Retry item list" /></div>}
    {(history.error || history.loading) && <div className="inset"><Loading list={history} id="history-retry" /></div>}
    {history.data && !history.error && !invalid && (rows.length ? <Table id="history-table" label="Stock movements" columns={['Date and time', 'Item', 'Change', 'Unit', 'Resulting balance', 'Saved by', 'Note']} numeric={[4]}>{rows.map(({ entry, date }) => <tr key={entry.id}>
      <td>{Number.isFinite(date.getTime()) ? <time dateTime={date.toISOString()}>{clock.format(date)}</time> : (entry.at || 'Unavailable')}</td><th scope="row">{entry.item}</th><td><span className={'pill ' + (entry.delta > 0 ? 'add' : 'reduce')}>{entry.delta > 0 ? 'Add +' : 'Reduce '}{entry.delta}</span></td><td>{units.find(([key]) => key === entry.unit)?.[1] ?? entry.unit}</td><td className="num">{entry.balance}</td><td>{entry.by}</td><td className="note-cell">{entry.note || 'None'}</td>
    </tr>)}</Table> : <p className="inset" role="status">{history.data.length ? 'No movements match your filters.' : 'No stock movements have been recorded yet.'}</p>)}
    </section></>;
}

function Catalog({ request, busy, operationLock, setBusy }) {
  const types = useList('types', request);
  const stock = useList('items', request);
  const write = useWrite(request, operationLock, setBusy);
  const [editor, setEditor] = useState('');
  const list = types.data || [];
  const ready = Boolean(list.length && !types.error && !types.loading);

  function open(next) { write.clear(); setEditor(next); }
  function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const name = fields.get('name').trim();
    if (!name) { write.setError('Enter a name.'); return; }
    const creatingType = editor === 'type';
    const type = ready && list.find(entry => String(entry.id) === fields.get('typeId'));
    if (!creatingType && !type) { write.setError('Choose an existing item type.'); return; }
    write.save(creatingType ? 'types' : 'items', 'POST', creatingType ? { name } : { name, typeId: type.id }, async confirm => {
      confirm(creatingType ? 'Item type saved.' : 'Item saved.');
      setEditor('');
      await Promise.all([types.load(), stock.load()]);
    });
  }

  return <><Heading title="Items and types"><div className="actions"><button id="create-type" disabled={busy} aria-expanded={editor === 'type'} aria-controls={editor === 'type' ? 'item-editor' : undefined} onClick={() => open('type')}>Create item type</button><button id="add-item" className="primary" disabled={busy || !ready} aria-expanded={editor === 'item'} aria-controls={editor === 'item' ? 'item-editor' : undefined} onClick={() => open('item')}>Add item</button></div></Heading>
    <Notice>{write.notice}</Notice>
    {editor && <section className="panel editor" id="item-editor"><h2>{editor === 'type' ? 'Create item type' : 'Add item'}</h2><form key={editor} id="item-form" onSubmit={submit}><fieldset disabled={busy} className="stack"><div className="fields">
      <Field id="item-name" name="name" label={editor === 'type' ? 'Type name' : 'Item name'} required autoFocus />
      {editor === 'item' && <Field id="item-type" label="Type"><select name="typeId" required defaultValue="" disabled={!ready}><option value="">Choose a type</option>{list.map(type => <option key={type.id} value={String(type.id)}>{type.name}</option>)}</select></Field>}
    </div><Notice error>{write.error}</Notice><div className="actions"><button id="save-item" className="primary" disabled={editor === 'item' && !ready}>{busy ? 'Saving…' : editor === 'type' ? 'Create type' : 'Add item'}</button><button id="cancel-item" type="button" onClick={() => open('')}>Cancel</button></div></fieldset></form></section>}
    <Loading list={types} id="types-retry" retry="Retry item types" /><Loading list={stock} id="catalog-items-retry" retry="Retry items" />
    {types.data && !types.error && (list.length ? <div className="groups">{list.map(type => {
      const items = (stock.data || []).filter(item => String(item.typeId) === String(type.id));
      return <section className="panel" key={type.id}><h2>{type.name}</h2>{stock.data && !stock.error && (items.length ? <ul>{items.map(item => <li key={item.id}>{item.name}</li>)}</ul> : <p>No items in this type.</p>)}</section>;
    })}</div> : <p className="panel">No item types yet. Create a type before adding an item.</p>)}
  </>;
}

function Accounts({ request, busy, operationLock, setBusy }) {
  const accounts = useList('accounts', request);
  const write = useWrite(request, operationLock, setBusy);
  const [editor, setEditor] = useState(null);
  const editing = editor?.id != null;

  function open(account) { write.clear(); setEditor(account); }
  function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const name = fields.get('name').trim();
    const password = fields.get('password');
    if (!name) { write.setError('Enter a username.'); return; }
    if ((!editing || password) && password.length < 12) { write.setError('Use at least 12 characters for the password.'); return; }
    write.save(editing ? 'accounts/' + encodeURIComponent(editor.id) : 'accounts', editing ? 'PUT' : 'POST', { name, password: password || null }, async confirm => {
      confirm(editing ? 'Staff account updated.' : 'Staff account created.');
      setEditor(null);
      await accounts.load();
    });
  }

  return <><Heading title="User accounts"><button className="primary" id="create-account" disabled={busy} aria-expanded={Boolean(editor && !editing)} aria-controls={editor && !editing ? 'account-editor' : undefined} onClick={() => open({ name: '' })}>Create Staff account</button></Heading>
    <Notice>{write.notice}</Notice>
    {editor && <section className="panel editor" id="account-editor"><div className="heading compact"><h2>{editing ? 'Edit account' : 'Create Staff account'}</h2><span id="account-role" className="pill">Role · Staff</span></div><form key={editing ? 'staff-' + editor.id : 'create'} id="account-form" onSubmit={submit}><fieldset className="stack" disabled={busy}>
      <div className="fields account-fields"><Field id="account-username" name="name" label="Username" defaultValue={editor.name} autoComplete="username" required autoFocus /><Field id="account-password" name="password" label={editing ? 'New password (optional)' : 'Password'} type="password" autoComplete="new-password" minLength={12} required={!editing} hint={editing ? 'Use at least 12 characters, or leave blank to keep the current password.' : 'Use at least 12 characters.'} /></div>
      <Notice error>{write.error}</Notice><div className="actions"><button className="primary" id="save-account">{busy ? 'Saving…' : editing ? 'Save changes' : 'Create Staff account'}</button><button type="button" id="cancel-account" onClick={() => open(null)}>Cancel</button></div>
    </fieldset></form></section>}
    <section className="panel flush" aria-label="Account directory">{(accounts.loading || accounts.error) && <div className="inset"><Loading list={accounts} id="accounts-retry" retry="Retry accounts" /></div>}
      {accounts.data && !accounts.error && (accounts.data.length ? <Table id="account-table" label="Account directory" columns={['Username', 'Role', 'Action']} numeric={[2]}>{accounts.data.map(account => <tr key={account.id}><th scope="row">{account.name}</th><td><span className="pill">{account.role}</span></td><td className="num">{account.role === 'Staff' && <button id={'edit-account-' + account.id} disabled={busy} aria-label={'Edit ' + account.name} aria-expanded={editor?.id === account.id} aria-controls={editor?.id === account.id ? 'account-editor' : undefined} onClick={() => open(account)}>Edit</button>}</td></tr>)}</Table> : <p className="inset">No accounts were returned.</p>)}
    </section></>;
}

createRoot(document.getElementById('root')).render(<App />);
