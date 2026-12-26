# DUBRAL — Passo 19: segurança efetiva da base de dados

Este patch é cumulativo com o Passo 18. Extrair na raiz da pasta `dubralv2` (a mesma que contém `package.json`). Não substitui `package.json`, `package-lock.json`, `.env`, `node_modules`, nem as seis migrações anteriores. Substitui apenas o módulo partilhado `supabase/functions/_shared/permissions.js` para reconhecer a permissão existente `answer_surveys`, acrescenta uma migração, um teste JavaScript e um teste SQL.

## O que muda
- Substitui as 33 políticas RLS antigas das nove tabelas, exigindo que a estrutura observada ainda corresponda às políticas analisadas. A migração é transacional e falha se houver incompatibilidades ou contas de autenticação duplicadas.
- Reconhece as chaves de resposta e resultados existentes, acrescenta `manage_sectors` ao catálogo sem modificar as atribuições dos cargos existentes.
- Identifica o funcionário através de `auth.uid()` e impede alterações diretas da associação à conta e a autopromoção. A sincronização do email pelo próprio funcionário exige a confirmação em Auth.
- Utilizadores comuns podem consultar o próprio perfil, catálogos necessários e questionários disponíveis para si ou a que responderam, e registar/editar respostas digitais próprias enquanto o questionário estiver aberto. As respostas manuais próprias continuam representadas pelo RPC de estado; o seu conteúdo só é consultável pelos perfis autorizados a ver resultados.
- Os perfis de gestão e resultados continuam a utilizar as permissões por cargo. Os gestores delegados de funcionários/cargos, sem `total`, só podem administrar utilizadores comuns e cargos sem privilégios elevados; a concessão de privilégios superiores é uma ação administrativa. A gestão de destinatários e de resultados ainda requer acesso ao diretório de funcionários conforme as consultas existentes do frontend. Convém reduzir esse acesso por finalidade numa evolução posterior, sobretudo se forem criados perfis delegados.
- A eliminação direta de funcionários por clientes autenticados fica bloqueada. Continua disponível a função segura de eliminação, através da Edge Function existente.
- Retira o acesso de `anon` e `authenticated` à função antiga de limpeza de respostas. Não executa essa limpeza. Verificar separadamente se existem tarefas Cron de retenção que a invoquem com credenciais privilegiadas.
- Desativa a associação automática antiga de contas por simples correspondência de email. As contas existentes não são alteradas. A Edge Function `invite-employee` do Passo 18 cria e associa a conta explicitamente. Publicar a função atualizada em coordenação com esta migração, numa janela de manutenção; confirmar o convite e a recuperação de palavra-passe antes de reabrir o serviço. Não expor o schema `dubral_private` na Data API; desativar registo público em Auth se o acesso for apenas por convite.

## Validar primeiro no Docker local
Na raiz do projeto:

```powershell
npm test
```

Resultado esperado: 353 testes aprovados. Executar também `npm run lint` e `npm run build` antes de publicar.

Com as seis migrações anteriores já aplicadas ao contentor local `supabase_db_DUBRAL_Teste_Novo`, executar, uma linha de cada vez (parar se houver erro):

```powershell
docker cp ".\supabase\migrations\20261226143000_effective_rls.sql" supabase_db_DUBRAL_Teste_Novo:/tmp/step19.sql
docker exec -e PGPASSWORD=postgres supabase_db_DUBRAL_Teste_Novo psql -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/step19.sql
docker cp ".\supabase\scripts\test_rls_step19.sql" supabase_db_DUBRAL_Teste_Novo:/tmp/test_rls_step19.sql
docker exec -e PGPASSWORD=postgres supabase_db_DUBRAL_Teste_Novo psql -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/test_rls_step19.sql
```

O teste SQL simula um funcionário e um administrador usando identidades do ambiente local, cria questionários/respostas de teste dentro de uma transação e termina com ROLLBACK. Não utiliza Resend. Espera-se a mensagem `PASSO 19: testes SQL aprovados; dados de teste revertidos`.

Repetir as contagens: 96 funcionários, 96 contas, 15 questionários, 866 respostas digitais e 1 manual, para a cópia restaurada de 26/12/2026. A tabela de permissões deverá conter uma chave adicional.

## Antes da publicação
Não executar `db push --linked` ainda. Confirmar os testes SQL no Docker e o funcionamento no navegador com funcionário e administrador; verificar autenticação, perfil, convites, questionários, respostas e exportação, e a segurança de funções/serviços externos. Os testes JavaScript passaram no ambiente de preparação com dependências já disponíveis, mas a migração ainda não foi executada pelo autor deste patch numa instância PostgreSQL/Supabase real. O teste SQL acompanha o patch precisamente para essa validação. Depois de confirmar o ambiente local, rever a ordem das sete migrações, atualização das Edge Functions, configuração do Resend e publicação do frontend em janela controlada. Manter o backup original privado e fazer um backup atualizado antes de produção. Nenhuma operação deste patch foi executada no site publicado.
