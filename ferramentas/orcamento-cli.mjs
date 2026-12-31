#!/usr/bin/env node
// CLI da família. Entra com e-mail e senha (signInWithPassword).
// Nunca usa a chave service_role.

const URL = process.env.ORCAMENTO_URL || 'https://uftjltanaiqvdatekroc.supabase.co';
const ANON = process.env.ORCAMENTO_ANON_KEY || 'sb_publishable_GoZlDUtla1khO1uUnQ3nRA_z6u1f-Xa';

function fail(message) {
  console.error(message);
  process.exit(1);
}

function usage() {
  console.log(`Uso:
  node ferramentas/orcamento-cli.mjs listar AAAA-MM
  node ferramentas/orcamento-cli.mjs adicionar --tipo expense|income --descricao "..." --fornecedor "..." --valor 10.50 --categoria "..." --data AAAA-MM-DD --vencimento AAAA-MM-DD --pagamento "..." --status pending|paid
  node ferramentas/orcamento-cli.mjs pagar ID
  node ferramentas/orcamento-cli.mjs excluir ID
  node ferramentas/orcamento-cli.mjs saldos [AAAA-MM]

Variáveis: ORCAMENTO_EMAIL e ORCAMENTO_PASSWORD.
Veja ACESSO-IA.md.`);
}

function args(list) {
  const flags = {};
  const pos = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (item.startsWith('--')) {
      const key = item.slice(2);
      const value = list[i + 1];
      if (!value || value.startsWith('--')) fail('Falta o valor de --' + key);
      flags[key] = value;
      i++;
    } else {
      pos.push(item);
    }
  }
  return { flags, pos };
}

function monthRange(ym) {
  if (!/^\d{4}-\d{2}$/.test(ym)) fail('Mês inválido. Use AAAA-MM.');
  const [year, month] = ym.split('-').map(Number);
  if (month < 1 || month > 12) fail('Mês inválido. Use AAAA-MM.');
  const last = new Date(year, month, 0).getDate();
  const mm = String(month).padStart(2, '0');
  return {
    ym,
    start: `${year}-${mm}-01`,
    end: `${year}-${mm}-${String(last).padStart(2, '0')}`
  };
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function money(value) {
  return Number(value || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function labelOf(row) {
  const supplier = (row.supplier || '').trim();
  const description = (row.description || '').trim();
  if (supplier && description) return `${supplier} — ${description}`;
  return supplier || description || 'Sem nome';
}

function inMonth(row, range) {
  const iso = row.due_date || row.date;
  return !!iso && iso >= range.start && iso <= range.end;
}

async function api(path, { method = 'GET', token, body, headers = {} } = {}) {
  const res = await fetch(URL + path, {
    method,
    headers: {
      apikey: ANON,
      Authorization: 'Bearer ' + (token || ANON),
      'Content-Type': 'application/json',
      ...headers
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = { message: text.slice(0, 300) }; }
  }
  if (!res.ok) {
    const message = data && (data.msg || data.message || data.error_description || data.error) || res.statusText;
    fail(message || ('HTTP ' + res.status));
  }
  return { data, headers: res.headers };
}

async function signIn() {
  const email = process.env.ORCAMENTO_EMAIL;
  const password = process.env.ORCAMENTO_PASSWORD;
  if (!email || !password) {
    fail('Defina ORCAMENTO_EMAIL e ORCAMENTO_PASSWORD. Veja ACESSO-IA.md.');
  }
  const { data } = await api('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email, password }
  });
  return { token: data.access_token, userId: data.user.id };
}

async function familyOf(token, userId) {
  const { data } = await api(
    '/rest/v1/family_members?user_id=eq.' + userId + '&select=family_id,role',
    { token }
  );
  if (!data || !data.length) fail('Usuário sem família.');
  const member = data.find(row => row.role === 'member') || data[0];
  const { data: families } = await api(
    '/rest/v1/families?id=eq.' + member.family_id + '&select=id,name',
    { token }
  );
  const family = families && families[0];
  return { id: member.family_id, name: family ? family.name : member.family_id, role: member.role };
}

async function countFamily(token, familyId) {
  const { headers } = await api(
    '/rest/v1/transactions?family_id=eq.' + familyId + '&select=id',
    { token, headers: { Prefer: 'count=exact', Range: '0-0' } }
  );
  const range = headers.get('content-range') || '';
  const total = range.split('/')[1];
  return total || '?';
}

async function rowsOfMonth(token, familyId, range) {
  const filter = [
    'and(due_date.gte.' + range.start + ',due_date.lte.' + range.end + ')',
    'and(due_date.is.null,date.gte.' + range.start + ',date.lte.' + range.end + ')'
  ].join(',');
  const { data } = await api(
    '/rest/v1/transactions?family_id=eq.' + familyId
      + '&or=(' + filter + ')'
      + '&select=id,type,description,supplier,amount,category,date,due_date,payment_method,status,payment_date'
      + '&order=due_date.asc,id.asc&limit=2000',
    { token }
  );
  return data || [];
}

async function listar(token, family, ym) {
  const range = monthRange(ym);
  const rows = await rowsOfMonth(token, family.id, range);
  console.log(`${family.name} · ${range.ym} · ${rows.length} lançamento(s)`);
  for (const row of rows) {
    const when = row.due_date || row.date;
    console.log(
      [
        String(row.id),
        when,
        row.status || 'pending',
        row.type,
        money(row.amount),
        labelOf(row),
        row.category || '',
        row.payment_method || ''
      ].join(' | ')
    );
  }
}

async function adicionar(token, userId, family, flags) {
  const type = flags.tipo;
  const amount = Number(String(flags.valor || '').replace(',', '.'));
  const date = flags.data;
  const due = flags.vencimento || date;
  const status = flags.status || 'pending';
  if (type !== 'expense' && type !== 'income') fail('--tipo deve ser expense ou income.');
  if (!Number.isFinite(amount) || amount <= 0) fail('--valor deve ser maior que zero.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) fail('--data deve ser AAAA-MM-DD.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due || '')) fail('--vencimento deve ser AAAA-MM-DD.');
  if (status !== 'pending' && status !== 'paid') fail('--status deve ser pending ou paid.');
  const payload = {
    user_id: userId,
    family_id: family.id,
    added_by: userId,
    type,
    description: flags.descricao || null,
    supplier: flags.fornecedor || null,
    amount,
    category: flags.categoria || null,
    date,
    due_date: due,
    payment_method: flags.pagamento || null,
    status,
    payment_date: status === 'paid' ? (flags.pagamento_em || date) : null,
    affects_balance: true,
    is_bill_payment: false
  };
  const { data } = await api('/rest/v1/transactions', {
    method: 'POST',
    token,
    headers: { Prefer: 'return=representation' },
    body: payload
  });
  const row = Array.isArray(data) ? data[0] : data;
  console.log('Criado | ' + row.id + ' | ' + (row.due_date || row.date) + ' | ' + row.status + ' | ' + money(row.amount) + ' | ' + labelOf(row));
}

async function pagar(token, id) {
  if (!/^\d+$/.test(String(id || ''))) fail('Informe o id numérico.');
  const { data } = await api('/rest/v1/transactions?id=eq.' + id, {
    method: 'PATCH',
    token,
    headers: { Prefer: 'return=representation' },
    body: { status: 'paid', payment_date: todayISO() }
  });
  const row = Array.isArray(data) ? data[0] : null;
  if (!row) fail('Lançamento não encontrado ou sem permissão.');
  console.log('Pago | ' + row.id + ' | ' + row.payment_date + ' | ' + money(row.amount) + ' | ' + labelOf(row));
}

async function excluir(token, id) {
  if (!/^\d+$/.test(String(id || ''))) fail('Informe o id numérico.');
  const { data } = await api('/rest/v1/transactions?id=eq.' + id, {
    method: 'DELETE',
    token,
    headers: { Prefer: 'return=representation' }
  });
  const row = Array.isArray(data) ? data[0] : null;
  if (!row) fail('Lançamento não encontrado ou sem permissão.');
  console.log('Excluído | ' + row.id + ' | ' + money(row.amount) + ' | ' + labelOf(row));
}

async function saldos(token, family, ym) {
  const range = monthRange(ym || todayISO().slice(0, 7));
  const total = await countFamily(token, family.id);
  const { data: all } = await api(
    '/rest/v1/transactions?family_id=eq.' + family.id
      + '&select=type,amount,status,affects_balance,payment_date,due_date,date,supplier,description'
      + '&limit=5000',
    { token }
  );
  const rows = all || [];
  const today = todayISO();
  let banco = 0;
  for (const row of rows) {
    if ((row.status || 'pending') !== 'paid') continue;
    if (row.affects_balance === false) continue;
    const when = row.payment_date || row.due_date || row.date;
    if (!when || when > today) continue;
    const value = Number(row.amount || 0);
    banco += row.type === 'income' ? value : -value;
  }
  const monthRows = rows.filter(row => inMonth(row, range));
  const accounts = new Map();
  let income = 0;
  let expense = 0;
  for (const row of monthRows) {
    const value = Number(row.amount || 0);
    const name = labelOf(row);
    if (!accounts.has(name)) accounts.set(name, { income: 0, expense: 0 });
    const bucket = accounts.get(name);
    if (row.type === 'income') {
      income += value;
      bucket.income += value;
    } else {
      expense += value;
      bucket.expense += value;
    }
  }
  console.log('Família: ' + family.name + ' (' + family.role + ')');
  console.log('Lançamentos da família: ' + total);
  console.log('Saldo banco (pagos até ' + today + '): R$ ' + money(banco));
  console.log('Mês ' + range.ym);
  console.log('  Receitas: R$ ' + money(income));
  console.log('  Despesas: R$ ' + money(expense));
  console.log('  Saldo: R$ ' + money(income - expense));
  console.log('Contas:');
  const ordered = [...accounts.entries()].sort((a, b) => (b[1].expense - b[1].income) - (a[1].expense - a[1].income));
  for (const [name, bucket] of ordered) {
    console.log('  ' + name + ' | receitas ' + money(bucket.income) + ' | despesas ' + money(bucket.expense) + ' | saldo ' + money(bucket.income - bucket.expense));
  }
  if (!ordered.length) console.log('  (nenhuma conta neste mês)');
}

const command = process.argv[2];
const { flags, pos } = args(process.argv.slice(3));

if (!command || command === 'ajuda' || command === '--help' || command === '-h') {
  usage();
  process.exit(command ? 0 : 1);
}

const session = await signIn();
const family = await familyOf(session.token, session.userId);

if (command === 'listar') await listar(session.token, family, pos[0]);
else if (command === 'adicionar') await adicionar(session.token, session.userId, family, flags);
else if (command === 'pagar') await pagar(session.token, pos[0]);
else if (command === 'excluir') await excluir(session.token, pos[0]);
else if (command === 'saldos') await saldos(session.token, family, pos[0]);
else fail('Comando desconhecido: ' + command);
