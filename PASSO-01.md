# Passo 01 — Proteger os convites de funcionários

Alteração funcional: `supabase/functions/invite-employee/index.ts`.
A função verifica o token com Supabase Auth e consulta as permissões na base de dados. Permite administradores, titulares de `total` e titulares de `manage_employees` (estes últimos não podem convidar administradores). Confirma o funcionário, o email e a inexistência de conta associada. Usa a configuração de servidor `APP_URL` (por omissão, https://dubral.vercel.app), não o redirecionamento enviado pelo navegador.

## Aplicar apenas este passo
1. Guarde uma cópia do ficheiro original e substitua-o pelo novo no projeto existente. Não substitua o seu `.env` nem altere a base de dados.
2. Confirme no Supabase as variáveis já existentes `SERVICE_ROLE_KEY` e `RESEND_API_KEY`; `SUPABASE_URL` é disponibilizada pelo ambiente. Se utilizar outro domínio, configure `APP_URL` como segredo da função e autorize o URL de recuperação nas definições Auth.
3. Num projeto de teste ligado ao CLI, publique apenas a função: `supabase functions deploy invite-employee --no-verify-jwt`. A validação do token é feita dentro da função, mantendo a configuração original. Não publicar as outras funções nesta etapa.
4. Teste com um administrador, um gestor de funcionários e um funcionário sem permissão, com contas fictícias. Só depois publique no projeto real.

## Testes locais
`npm ci` seguido de `node tests/invite-employee.test.cjs`.
13 cenários simulados passaram. Não houve ligação ao Supabase real, envio de emails ou validação integral no runtime Deno. As políticas RLS, a segurança das restantes funções e o reenvio de convites ainda não foram corrigidos.

O ZIP contém o código-fonte, sem `.env`, `node_modules`, `.git` ou ficheiros temporários da CLI. Para executar uma cópia nova, use o seu `.env` original em segurança e `npm ci`.
