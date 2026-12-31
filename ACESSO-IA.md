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
