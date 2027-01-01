// Endpoint interno da Muse e da Musa.
// A service_role ignora o RLS, então nenhuma consulta ou escrita
// sai da família Bassani Lara, e o lançamento fica no usuário de automação.

const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const FAMILY_ID = 'adff22a2-f99f-404e-98a2-fafe90e4238a';
const AUTOMATION_USER_ID = '64d81c35-6a31-41f5-aedc-5759aac563b1';
const KEY_MIN = 32;

function fail(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function sameId(left, right) {
  return String(left || '').trim().toLowerCase() === String(right || '').trim().toLowerCase();
}

function safeEqual(left, right) {
  const a = crypto.createHash('sha256').update(String(left), 'utf8').digest();
  const b = crypto.createHash('sha256').update(String(right), 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function actorOf(headerValue) {
  const presented = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof presented !== 'string' || presented.length < KEY_MIN) return null;
  const keys = [
    ['muse', process.env.IA_KEY_MUSE],
    ['musa', process.env.IA_KEY_MUSA]
  ];
  for (const [name, secret] of keys) {
    if (typeof secret === 'string' && secret.length >= KEY_MIN && safeEqual(presented, secret)) {
      return name;
    }
  }
  return null;
}

function send(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(status).json(body);
}

function readInput(req) {
  const query = req.query && typeof req.query === 'object' ? req.query : {};
  if (req.method === 'GET') return { ...query };
  let body = req.body;
  if (typeof body === 'string' && body.trim()) {
    try {
      body = JSON.parse(body);
    } catch (e) {
      return null;
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) body = {};
  return { ...query, ...body };
}

function rejectedScope(input) {
  const family = input.family_id || input.familia_id || input.familyId;
  if (family != null && String(family).trim() !== '' && !sameId(family, FAMILY_ID)) return true;
  const user = input.user_id || input.userId;
  if (user != null && String(user).trim() !== '' && !sameId(user, AUTOMATION_USER_ID)) return true;
  const added = input.added_by || input.addedBy;
  if (added != null && String(added).trim() !== '' && !sameId(added, AUTOMATION_USER_ID)) return true;
  return false;
}

function monthRange(ym) {
  if (!/^\d{4}-\d{2}$/.test(String(ym || ''))) fail('Mês inválido. Use AAAA-MM.', 400);
  const [year, month] = String(ym).split('-').map(Number);
  if (month < 1 || month > 12) fail('Mês inválido. Use AAAA-MM.', 400);
  const last = new Date(year, month, 0).getDate();
  const mm = String(month).padStart(2, '0');
  return {
    ym: year + '-' + mm,
    start: year + '-' + mm + '-01',
    end: year + '-' + mm + '-' + String(last).padStart(2, '0')
  };
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function round2(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function labelOf(row) {
  const supplier = String(row.supplier || '').trim();
  const description = String(row.description || '').trim();
  if (supplier && description) return supplier + ' — ' + description;
  return supplier || description || 'Sem nome';
}

function inMonth(row, range) {
  const iso = row.due_date || row.date;
  return !!iso && iso >= range.start && iso <= range.end;
}

function shape(row) {
  return {
    id: row.id,
    family_id: row.family_id,
    data: row.due_date || row.date,
    vencimento: row.due_date || null,
    data_lancamento: row.date,
    status: row.status || 'pending',
    tipo: row.type,
    valor: round2(row.amount),
    nome: labelOf(row),
    descricao: row.description || null,
    fornecedor: row.supplier || null,
    categoria: row.category || null,
    pagamento: row.payment_method || null,
    payment_date: row.payment_date || null,
    user_id: row.user_id || null,
    added_by: row.added_by || null
  };
}

function dbFail(error) {
  const err = new Error((error && error.message) || 'Erro no banco.');
  err.status = 500;
  throw err;
}

function scoped(supabase) {
  return {
    select(columns, options) {
      return supabase.from('transactions').select(columns, options).eq('family_id', FAMILY_ID);
    },
    update(values) {
      const safe = { ...values };
      delete safe.family_id;
      delete safe.user_id;
      delete safe.added_by;
      return supabase.from('transactions').update(safe).eq('family_id', FAMILY_ID);
    },
    remove() {
      return supabase.from('transactions').delete().eq('family_id', FAMILY_ID);
    },
    insert(values) {
      const safe = { ...values };
      delete safe.family_id;
      delete safe.user_id;
      delete safe.added_by;
      return supabase.from('transactions').insert({
        ...safe,
        family_id: FAMILY_ID,
        user_id: AUTOMATION_USER_ID,
        added_by: AUTOMATION_USER_ID
      });
    }
  };
}

const ROW_COLUMNS = 'id,family_id,user_id,added_by,type,description,supplier,amount,category,date,due_date,payment_method,status,payment_date';

async function familyContext(supabase) {
  const { data: member, error: memberError } = await supabase
    .from('family_members')
    .select('role')
    .eq('family_id', FAMILY_ID)
    .eq('user_id', AUTOMATION_USER_ID)
    .maybeSingle();
  if (memberError) dbFail(memberError);
  if (!member) fail('Usuário de automação sem vínculo com a família Bassani Lara.', 500);

  const { data: family, error: familyError } = await supabase
    .from('families')
    .select('id,name')
    .eq('id', FAMILY_ID)
    .maybeSingle();
  if (familyError) dbFail(familyError);
  return {
    id: FAMILY_ID,
    name: (family && family.name) || 'Bassani Lara',
    role: member.role || 'member'
  };
}

async function rowsOfMonth(supabase, range) {
  const filter = [
    'and(due_date.gte.' + range.start + ',due_date.lte.' + range.end + ')',
    'and(due_date.is.null,date.gte.' + range.start + ',date.lte.' + range.end + ')'
  ].join(',');
  const { data, error } = await scoped(supabase)
    .select(ROW_COLUMNS)
    .or(filter)
    .order('due_date', { ascending: true })
    .order('id', { ascending: true })
    .limit(2000);
  if (error) dbFail(error);
  return data || [];
}

async function listar(supabase, family, ym) {
  const range = monthRange(ym);
  const rows = await rowsOfMonth(supabase, range);
  return {
    familia: family.name,
    family_id: FAMILY_ID,
    mes: range.ym,
    total: rows.length,
    lancamentos: rows.map(shape)
  };
}

async function adicionar(supabase, flags) {
  const type = flags.tipo;
  const amount = Number(String(flags.valor == null ? '' : flags.valor).replace(',', '.'));
  const date = flags.data;
  const due = flags.vencimento || date;
  const status = flags.status || 'pending';
  if (type !== 'expense' && type !== 'income') fail('--tipo deve ser expense ou income.', 400);
  if (!Number.isFinite(amount) || amount <= 0) fail('--valor deve ser maior que zero.', 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) fail('--data deve ser AAAA-MM-DD.', 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due || '')) fail('--vencimento deve ser AAAA-MM-DD.', 400);
  if (status !== 'pending' && status !== 'paid') fail('--status deve ser pending ou paid.', 400);
  const payload = {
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
  const { data, error } = await scoped(supabase)
    .insert(payload)
    .select(ROW_COLUMNS)
    .single();
  if (error) dbFail(error);
  if (!data || !sameId(data.family_id, FAMILY_ID)) {
    fail('A gravação não ficou na família Bassani Lara.', 500);
  }
  return { criado: shape(data) };
}

function numericId(id) {
  if (!/^\d{1,18}$/.test(String(id || ''))) fail('Informe o id numérico.', 400);
  return String(id);
}

function sent(input, name) {
  return Object.prototype.hasOwnProperty.call(input, name);
}

function textOrNull(value) {
  if (value == null) return null;
  const text = String(value);
  return text === '' ? null : text;
}

async function editar(supabase, input) {
  const clean = numericId(input.id);
  const { data: currentData, error: readError } = await scoped(supabase)
    .select(ROW_COLUMNS)
    .eq('id', clean);
  if (readError) dbFail(readError);
  const current = Array.isArray(currentData) ? currentData[0] : null;
  if (!current || !sameId(current.family_id, FAMILY_ID)) {
    fail('Lançamento não encontrado ou sem permissão.', 404);
  }

  const patch = {};
  if (sent(input, 'tipo')) {
    const type = input.tipo;
    if (type !== 'expense' && type !== 'income') fail('--tipo deve ser expense ou income.', 400);
    patch.type = type;
  }
  if (sent(input, 'descricao')) patch.description = textOrNull(input.descricao);
  if (sent(input, 'fornecedor')) patch.supplier = textOrNull(input.fornecedor);
  if (sent(input, 'valor')) {
    const amount = Number(String(input.valor == null ? '' : input.valor).replace(',', '.'));
    if (!Number.isFinite(amount) || amount <= 0) fail('--valor deve ser maior que zero.', 400);
    patch.amount = amount;
  }
  if (sent(input, 'categoria')) patch.category = textOrNull(input.categoria);
  if (sent(input, 'data')) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.data || '')) fail('--data deve ser AAAA-MM-DD.', 400);
    patch.date = input.data;
  }
  if (sent(input, 'vencimento')) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.vencimento || '')) fail('--vencimento deve ser AAAA-MM-DD.', 400);
    patch.due_date = input.vencimento;
  }
  if (sent(input, 'pagamento')) patch.payment_method = textOrNull(input.pagamento);
  if (sent(input, 'status')) {
    const status = input.status;
    if (status !== 'pending' && status !== 'paid') fail('--status deve ser pending ou paid.', 400);
    patch.status = status;
    const previous = current.status || 'pending';
    if (status === 'paid' && previous !== 'paid') patch.payment_date = todayISO();
    if (status === 'pending' && previous !== 'pending') patch.payment_date = null;
  }
  if (Object.keys(patch).length === 0) fail('Informe ao menos um campo para alterar.', 400);

  const { data, error } = await scoped(supabase)
    .update(patch)
    .eq('id', clean)
    .select(ROW_COLUMNS);
  if (error) dbFail(error);
  const row = Array.isArray(data) ? data[0] : null;
  if (!row || !sameId(row.family_id, FAMILY_ID)) {
    fail('Lançamento não encontrado ou sem permissão.', 404);
  }
  return { editado: shape(row) };
}

async function pagar(supabase, id) {
  const clean = numericId(id);
  const { data, error } = await scoped(supabase)
    .update({ status: 'paid', payment_date: todayISO() })
    .eq('id', clean)
    .select(ROW_COLUMNS);
  if (error) dbFail(error);
  const row = Array.isArray(data) ? data[0] : null;
  if (!row || !sameId(row.family_id, FAMILY_ID)) {
    fail('Lançamento não encontrado ou sem permissão.', 404);
  }
  return { pago: shape(row) };
}

async function excluir(supabase, id) {
  const clean = numericId(id);
  const { data, error } = await scoped(supabase)
    .remove()
    .eq('id', clean)
    .select(ROW_COLUMNS);
  if (error) dbFail(error);
  const row = Array.isArray(data) ? data[0] : null;
  if (!row || !sameId(row.family_id, FAMILY_ID)) {
    fail('Lançamento não encontrado ou sem permissão.', 404);
  }
  return { excluido: shape(row) };
}

async function allFamilyRows(supabase) {
  const pageSize = 1000;
  const rows = [];
  for (let from = 0; from < 20000; from += pageSize) {
    const { data, error } = await scoped(supabase)
      .select('type,amount,status,affects_balance,payment_date,due_date,date,supplier,description')
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) dbFail(error);
    const chunk = data || [];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
  }
  return rows;
}

async function saldos(supabase, family, ym) {
  const range = monthRange(ym || todayISO().slice(0, 7));
  const { count, error: countError } = await scoped(supabase)
    .select('id', { count: 'exact', head: true });
  if (countError) dbFail(countError);
  const rows = await allFamilyRows(supabase);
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
  const ordered = [...accounts.entries()].sort((a, b) => (b[1].expense - b[1].income) - (a[1].expense - a[1].income));
  return {
    familia: family.name,
    family_id: FAMILY_ID,
    papel: family.role,
    lancamentos_familia: count == null ? rows.length : count,
    saldo_banco: round2(banco),
    ate: today,
    mes: range.ym,
    receitas: round2(income),
    despesas: round2(expense),
    saldo: round2(income - expense),
    contas: ordered.map(([nome, bucket]) => ({
      nome,
      receitas: round2(bucket.income),
      despesas: round2(bucket.expense),
      saldo: round2(bucket.income - bucket.expense)
    }))
  };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return send(res, 405, { ok: false, error: 'Use GET ou POST.' });
  }

  const actor = actorOf((req.headers || {})['x-api-key']);
  if (!actor) {
    return send(res, 401, { ok: false, error: 'Chave de API ausente ou inválida.' });
  }

  const input = readInput(req);
  if (!input) {
    return send(res, 400, { ok: false, error: 'JSON inválido.' });
  }
  if (rejectedScope(input)) {
    return send(res, 403, { ok: false, error: 'Este endpoint só acessa a família Bassani Lara.' });
  }

  const op = String(input.op || '').trim().toLowerCase();
  if (!['listar', 'adicionar', 'pagar', 'editar', 'excluir', 'saldos'].includes(op)) {
    return send(res, 400, { ok: false, error: 'Comando desconhecido. Use listar, adicionar, pagar, editar, excluir ou saldos.' });
  }
  if (req.method === 'GET' && op !== 'listar' && op !== 'saldos') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { ok: false, error: 'Use POST para adicionar, pagar, editar e excluir.' });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    return send(res, 500, { ok: false, error: 'Servidor sem configuração do banco.' });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  try {
    const family = await familyContext(supabase);
    let result;
    if (op === 'listar') result = await listar(supabase, family, input.mes);
    else if (op === 'adicionar') result = await adicionar(supabase, input);
    else if (op === 'pagar') result = await pagar(supabase, input.id);
    else if (op === 'editar') result = await editar(supabase, input);
    else if (op === 'excluir') result = await excluir(supabase, input.id);
    else result = await saldos(supabase, family, input.mes);
    return send(res, 200, { ok: true, ator: actor, ...result });
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error('api/ia', e.message);
    return send(res, status, { ok: false, error: e.message || 'Não foi possível concluir a operação.' });
  }
};
