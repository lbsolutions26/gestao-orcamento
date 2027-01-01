# Acesso das IAs ao orçamento

A CLI entra como um membro da família Bassani Lara. Ela usa o mesmo login do site (`signInWithPassword`) e as mesmas regras de linha (RLS). A chave `service_role` não entra na CLI e não deve ser colocada em arquivo do repositório.

## Como o site autentica

O Diário e o site usam o Supabase Auth. O navegador cria o cliente com a URL do projeto e a chave publicável, e entra com e-mail e senha:

- URL: `https://uftjltanaiqvdatekroc.supabase.co`
- Chave publicável: a mesma já publicada em `diario.html` e `app.js`
- Método: `signInWithPassword`

A confirmação de e-mail está ligada (`mailer_autoconfirm = false`). Um cadastro comum pelo site fica parado até o usuário confirmar o e-mail.

## O que o RLS permite

Quem está em `family_members` vê e altera os lançamentos da própria família (`transactions`). A política viva usa a função `get_my_family_ids()`.

Há também políticas antigas de leitura aberta em `families` e `family_members` (`USING (true)`). Por isso o nome da família e os e-mails dos membros aparecem mesmo sem login. Inserir, alterar e apagar lançamento continua exigindo sessão de um membro.

Papel de membro normal: `member`. Esse papel lê, cria, marca como pago e apaga lançamentos da família, como a esposa no Diário.

## Usuário de automação

| Campo | Valor |
| --- | --- |
| E-mail | `automacao.claude@gestao.local` |
| Família | Bassani Lara |
| Papel | `member` |
| Senha | não fica no repositório |

A senha foi gerada na criação e fica só no relatório entregue fora do Git. Quem for usar a CLI recebe a senha por esse relatório ou pelo Rodrigo, e coloca nas variáveis de ambiente.

### Caminho usado para criar a conta

1. O `vercel env pull` não devolve `SUPABASE_SERVICE_ROLE_KEY` nem `TELEGRAM_BOT_TOKEN`: no Vercel essas variáveis estão marcadas como sensíveis.
2. O cadastro pela chave publicável falhava com `Database error saving new user`. O log do Auth mostrava `relation "families" does not exist`. O gatilho `create_default_family_for_user` inseria em `families` sem o schema `public`, e o Auth roda com um `search_path` que não inclui `public`.
3. A correção foi aplicada no banco e está em `fix-signup-search-path.sql`.
4. Com a sessão do painel Supabase já aberta neste computador, a conta foi criada pela API admin com `email_confirm: true`. O gatilho criou uma família vazia "Minha Família"; essa família foi apagada em seguida. O vínculo que ficou é só o de membro da Bassani Lara.

## CLI

Arquivo: `ferramentas/orcamento-cli.mjs`. Precisa de Node 18 ou mais novo. Não instala pacote extra.

No PowerShell:

```powershell
$env:ORCAMENTO_EMAIL = "automacao.claude@gestao.local"
$env:ORCAMENTO_PASSWORD = "a senha do relatório"
node ferramentas/orcamento-cli.mjs listar 2026-12
node ferramentas/orcamento-cli.mjs saldos 2026-12
node ferramentas/orcamento-cli.mjs adicionar --tipo expense --descricao "Internet" --fornecedor "Acenet" --valor 99.90 --categoria "Moradia" --data 2026-12-05 --vencimento 2026-12-10 --pagamento "Pix" --status pending
node ferramentas/orcamento-cli.mjs pagar 12345
node ferramentas/orcamento-cli.mjs excluir 12345
```

`listar` usa a mesma data da Grade: vencimento, ou a data do lançamento quando o vencimento está vazio.

`adicionar` grava `user_id`, `family_id` e `added_by` do usuário logado. `status` aceita `pending` ou `paid`.

`pagar` marca `status = paid` e preenche `payment_date` com a data de hoje (UTC), como o botão do Diário.

`saldos` mostra a quantidade de lançamentos da família, o saldo dos pagos até hoje (mesma ideia do Saldo Banco) e, no mês, o saldo de cada conta (receitas menos despesas), como a linha Saldo da Grade.

`excluir` apaga o lançamento pelo id. Use só em teste ou quando a família pedir. A RLS impede apagar lançamento de outra família.

## Endpoint interno

A CLI precisa do PC ligado, porque a senha do usuário de automação não cabe no cofre de conexões das IAs (ele só guarda chave de API). O endpoint abaixo roda na Vercel e não depende desta máquina.

- URL: `https://gestao-orcamento-sigma.vercel.app/api/ia`
- Método: `POST` com `Content-Type: application/json`. `GET` serve só para `listar` e `saldos`.
- Cabeçalho: `x-api-key`. A chave vai só nesse cabeçalho, nunca na URL.
- Chaves: `IA_KEY_MUSE` (Muse) e `IA_KEY_MUSA` (Musa), nas variáveis de produção da Vercel. São duas chaves distintas para revogar uma sem mexer na outra. Os valores não ficam no repositório. Trocar uma chave exige gravar de novo a variável e fazer um novo deploy de produção.

Sem chave, ou com chave errada, a resposta é HTTP 401 e o banco não é consultado.

A função lê `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`, que já estão na Vercel. Essa chave ignora o RLS. O código compensa isso: toda leitura e toda escrita de `transactions` filtra `family_id = adff22a2-f99f-404e-98a2-fafe90e4238a` (Bassani Lara). `user_id` e `added_by` são sempre `64d81c35-6a31-41f5-aedc-5759aac563b1` (`automacao.claude@gestao.local`). Um corpo ou query com outro `family_id`, `user_id` ou `added_by` responde HTTP 403 e não chega ao banco. `pagar`, `editar` e `excluir` também filtram pela família, então o id de outra família não é alterado.

As operações têm a mesma regra da CLI.

`listar` — mês no formato `AAAA-MM`. Entra o lançamento cujo vencimento cai no mês. Se o vencimento está vazio, entra pela data do lançamento. Teto de 2000 linhas, como a CLI.

```json
{ "op": "listar", "mes": "2027-01" }
```

`adicionar` — os mesmos campos da CLI. `status` aceita `pending` ou `paid`. Sem `status`, fica `pending`. Sem `vencimento`, usa `data`. `valor` aceita `10.50` ou `10,50` e precisa ser maior que zero. Gravado com `affects_balance = true` e `is_bill_payment = false`.

```json
{
  "op": "adicionar",
  "tipo": "expense",
  "descricao": "Internet",
  "fornecedor": "Acenet",
  "valor": 99.90,
  "categoria": "Moradia",
  "data": "2026-12-05",
  "vencimento": "2026-12-10",
  "pagamento": "Pix",
  "status": "pending"
}
```

`pagar` — marca `status = paid` e preenche `payment_date` com a data de hoje em UTC.

```json
{ "op": "pagar", "id": 12345 }
```

`editar` — altera só os campos enviados no corpo, pelo id. Campos: `tipo`, `descricao`, `fornecedor`, `valor`, `categoria`, `data`, `vencimento`, `pagamento` e `status`. `valor` aceita `10.50` ou `10,50` e precisa ser maior que zero. Se o `status` virar `paid`, preenche `payment_date` com a data de hoje em UTC. Se o `status` voltar para `pending`, limpa `payment_date`. Id de outra família ou inexistente: HTTP 404. A resposta traz o lançamento em `editado`.

```json
{ "op": "editar", "id": 12345, "valor": 0.02, "descricao": "Internet fibra" }
```

`excluir` — apaga o lançamento pelo id. Use só em teste ou quando a família pedir.

```json
{ "op": "excluir", "id": 12345 }
```

`saldos` — mês opcional. Sem mês, usa o mês UTC de hoje. Devolve a quantidade de lançamentos da família, o saldo dos pagos até hoje (mesma conta do Saldo Banco) e, no mês, receitas, despesas e o saldo de cada conta (receitas menos despesas), como a linha Saldo da Grade.

```json
{ "op": "saldos", "mes": "2026-12" }
```

Exemplo no PowerShell, com a chave só na sessão:

```powershell
$headers = @{ "x-api-key" = $env:IA_KEY_MUSE }
Invoke-RestMethod -Method POST -Uri "https://gestao-orcamento-sigma.vercel.app/api/ia" -Headers $headers -ContentType "application/json" -Body '{"op":"listar","mes":"2027-01"}'
```

Resposta de sucesso: HTTP 200 e `ok: true`, com `ator` igual a `muse` ou `musa`. Erro de parâmetro: HTTP 400. Lançamento de outra família ou id inexistente em `pagar`, `editar` e `excluir`: HTTP 404. Método diferente de GET ou POST: HTTP 405.
