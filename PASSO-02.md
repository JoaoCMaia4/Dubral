# Passo 02 — Proteger o envio de notificações de questionários

Versão cumulativa: conserva integralmente o passo 01.

## Alterações
- `supabase/functions/send-survey-notification/index.ts`: valida o token com Supabase Auth e as permissões na base de dados. Administradores, `total` e `create_all_surveys` podem notificar qualquer questionário elegível; `create_own_surveys` apenas os seus. Recusa pedidos sem autenticação, sem permissão, com questionários não ativos, modelos, fora do período ou com datas inválidas. Respeita `notification_sent_at` quando já preenchido. Usa `APP_URL` do servidor (HTTPS; omissão: https://dubral.vercel.app), ignora URLs do pedido, escapa conteúdo HTML e evita devolver dados pessoais e detalhes internos dos erros. Mantém a seleção de destinatários original e deduplica endereços na mesma chamada.
- `src/pages/SurveyBuilder.jsx`: remove o URL enviado pelo browser e atribui `created_by_id` apenas na criação, preservando o criador durante edições normais. Esta alteração suporta a verificação de propriedade no servidor, mas não impede alterações diretas à base de dados sem políticas RLS adequadas.
- `tests/send-survey-notification.test.cjs`: testes locais simulados.

## Aplicação
1. Guarde uma cópia dos ficheiros atuais. Substitua os dois ficheiros de código indicados. Conserve o `.env` e as configurações existentes; não é necessário alterar a base de dados neste passo.
2. Verifique os segredos `SERVICE_ROLE_KEY` e `RESEND_API_KEY`; `SUPABASE_URL` é fornecido pelo ambiente. Se usar um domínio diferente, configure `APP_URL` no servidor com o URL HTTPS correto. É a mesma variável usada no passo 01.
3. Antes de publicar no ambiente real, confirme se existe um cron que invoca `send-survey-notification`. A função agora exige um token de utilizador autorizado; chamadas automáticas só com uma chave de serviço deixarão de funcionar. Não foi incluído um novo mecanismo de autorização de cron nesta etapa. Se existir esse cron, adapte-o e valide-o antes de publicar em produção; não desative a proteção para o contornar.
4. Num ambiente de teste com o CLI ligado ao projeto certo, publique `supabase functions deploy send-survey-notification --no-verify-jwt`. A configuração JWT original é mantida porque a autenticação é feita dentro da função. Publique também o frontend atualizado através do processo habitual. Teste com contas fictícias antes de aplicar em produção.

## Verificações
`npm ci`, `node tests/send-survey-notification.test.cjs` e `node tests/invite-employee.test.cjs`. Foram aprovados 29 cenários simulados do passo 02 e 13 do passo 01. Os testes usam transpilação TypeScript e simulações de Supabase/Resend; não são testes de integração no Deno ou na produção.

## Limitações deliberadas
As políticas RLS não estão incluídas no ZIP. É indispensável verificar que ninguém pode atribuir a si próprio permissões ou alterar indevidamente o proprietário/destinatários de um questionário. O envio agendado, a persistência de `notification_sent_at`, a deduplicação entre chamadas concorrentes e as tentativas de reenvio continuam por resolver. Nenhum dado real foi modificado.
