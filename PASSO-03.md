# Passo 03 — Eliminação segura de funcionários

Versão cumulativa: mantém os passos 01 e 02. Apenas a operação de eliminação foi alterada.

## O que mudou
- A Edge Function `delete-employee` valida o token e o pedido. A autorização administrativa é confirmada novamente na base de dados, dentro da transação. Não aceita IDs de autorização fornecidos pelo browser.
- A migração `supabase/migrations/20261214204000_safe_employee_deletion.sql` cria uma função SQL de execução reservada a `service_role`. A eliminação dos cargos, funcionário e conta de autenticação associada é atómica: qualquer erro SQL reverte tudo. A conta é eliminada diretamente em `auth.users` na mesma transação, em vez de uma chamada separada à API Auth. Não se alteram tabelas existentes nem se eliminam dados ao instalar a migração.
- Por precaução, impede eliminar o próprio funcionário, contas partilhadas e funcionários com respostas digitais, respostas manuais identificadas pelo número, questionários criados ou destinatários individuais registados. Preservar histórico é uma decisão deliberada deste passo. A desativação de funcionários não está implementada.
- A interface esconde a opção Apagar de não administradores e do próprio utilizador, mantém o diálogo durante o pedido, interpreta mensagens da função e atualiza a lista em caso de sucesso ou erro.

## Instalação (por esta ordem)
1. Faça uma cópia de segurança e use primeiro um projeto Supabase de testes. Confirme tabelas, colunas, tipos, relações, triggers e políticas existentes. O ZIP não contém o esquema atual da produção. Verifique em particular se existem outras referências ou regras de eliminação em cascata e se a conta Auth é exclusiva de um funcionário.
2. No SQL Editor desse projeto, execute o conteúdo integral de `supabase/migrations/20261214204000_safe_employee_deletion.sql`. Alternativamente aplique esta migração através do processo de migrações já usado pela equipa, sem executar migrações desconhecidas. A função deve ser criada por uma role com privilégios adequados sobre as tabelas públicas e `auth.users`. Confirme que apenas a role de serviço e os proprietários autorizados a podem executar.
3. Publique a Edge Function no projeto correto: `supabase functions deploy delete-employee --no-verify-jwt`. A autenticação é validada internamente. Conserve o segredo `SERVICE_ROLE_KEY` e o `.env` local. Depois publique o frontend atualizado.
4. Teste com registos fictícios: administrador a eliminar funcionário sem conta e com conta; gestor normal; tentativa de eliminar a própria conta; funcionário com histórico; erro de restrição FK e confirmação de que os cargos continuam associados; conta com objetos Storage, se aplicável. Verifique também se a conta eliminada não consegue voltar a iniciar sessão. Não teste com funcionários reais.

## Testes locais
`npm ci` (se necessário); `node tests/delete-employee.test.cjs`; `node tests/invite-employee.test.cjs`; `node tests/send-survey-notification.test.cjs`.
Foram aprovados 24 cenários simulados do passo 03, 13 do passo 01 e 29 do passo 02. A sintaxe JSX do ficheiro Employees foi verificada por transpilação TypeScript. Os testes simulam a resposta da RPC: não executam o SQL nem confirmam o rollback num PostgreSQL real. A compilação integral e os testes de integração ainda estão pendentes.

## Limitações e reversão
- A migração precisa de ser validada no esquema real antes da produção. Os bloqueios de tabelas são curtos, mas podem gerar espera ou erros de concorrência. Uma restrição ou trigger pode impedir a operação; não deve ser removida só para forçar uma eliminação.
- A eliminação direta de `auth.users` é suportada pelo Supabase (https://supabase.com/docs/guides/auth/managing-user-data). Verifique as dependências Auth e Storage; o JWT emitido antes da eliminação pode manter validade até expirar. As políticas RLS continuam essenciais, incluindo impedir elevação indevida de privilégios ou eliminações diretas pelo browser.
- As verificações protegem as referências conhecidas do código, não garantem todas as dependências do esquema real.
- Caso seja necessário voltar à versão anterior, suspenda a eliminação até revisão. Não volte à função antiga sem ponderar o risco de perda parcial de dados. Para remover a nova RPC, após retirar a Edge Function que depende dela: `DROP FUNCTION IF EXISTS public.dubral_delete_employee(text, uuid);`. Isto não recupera dados eliminados anteriormente.
