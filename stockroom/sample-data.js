// Data for the public demo lives only in this page's memory.
const types = ['Packaging', 'Stationery', 'Accessories'].map((name, i) => ({ id: i + 1, name }));
const items = [
  ['Bubble mailers', 1, 48, 4, 1],
  ['Packing tape', 1, 24, 6, 2],
  ['Shipping labels', 1, 120, 8, 3],
  ['A4 paper', 2, 500, 12, 3],
  ['Marker pens', 2, 36, 5, 0],
  ['USB-C cables', 3, 18, 2, 1],
].map(([name, typeId, pieces, box, carton], i) => ({
  id: i + 1, name, typeId, type: types[typeId - 1].name, balances: { pieces, box, carton }
}));

const history = [];
function log(item, unit, delta, note, by = 'Demo visitor', time = Date.now()) {
  history.unshift({
    id: history.length + 1, itemId: item.id, item: item.name, unit, delta,
    balance: item.balances[unit], note, by, at: new Date(time).toISOString()
  });
}
for (const item of items) {
  for (const [unit, count] of Object.entries(item.balances)) {
    if (count) log(item, unit, count, 'Opening balance', 'Sample team', Date.now() - (48 - history.length) * 3600000);
  }
}
function reject(demoMessage) {
  throw Object.assign(new Error(demoMessage), { status: 400, demoMessage });
}
export async function demoApi(path, method, body) {
  if (method === 'GET') {
    if (path === 'setup') return { needed: false };
    if (path === 'me') return { name: 'Demo visitor', role: 'Admin' };
    if (path === 'history') return history.slice();
    if (path === 'types') return types.slice();
    if (path === 'items') return structuredClone(items).sort((a,b) => a.name.localeCompare(b.name));
  }
  if (method === 'POST' && path === 'adjustments') {
    const { itemId, unit, delta, note } = body;
    const item = items.find(row => row.id === itemId);
    if (!item || !Object.hasOwn(item.balances, unit)) reject('Select an item and unit.');
    if (!Number.isInteger(delta) || !delta || Math.abs(delta) > 1000000) reject('Enter a whole quantity from 1 to 1,000,000.');
    if (note.length > 250) reject('Keep the note under 251 characters.');
    const balance = item.balances[unit] + delta;
    if (balance < 0) reject('There is not enough stock for this reduction. Choose a smaller quantity.');
    if (balance > 1000000000) reject('This change exceeds the maximum balance.');
    item.balances[unit] = balance;
    log(item, unit, delta, note);
    return { balance };
  }
  if (method === 'POST' && (path === 'types' || path === 'items')) {
    const name = body.name.trim();
    if (!name || name.length > 80) reject('Enter a name up to 80 characters.');
    const matches = row => row.name.toLowerCase() === name.toLowerCase();
    if (path === 'types') {
      if (types.some(matches)) reject('This type already exists.');
      return types.push({ id: types.length + 1, name });
    }
    const type = types.find(row => row.id === body.typeId);
    if (!type) reject('Select an item type.');
    if (items.some(row => matches(row) && row.typeId === type.id)) reject('This item already exists for that type.');
    return items.push({ id: items.length + 1, name, typeId: type.id, type: type.name, balances: { pieces: 0, box: 0, carton: 0 } });
  }
  reject('This feature is available in the full app.');
}