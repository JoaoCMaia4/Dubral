# Passo 14 — Emails agendados, lembretes e prevenção de duplicações

Versão cumulativa do Passo 13. Design, dependências e funcionalidades restantes mantidos.

## Comportamento implementado

- A função `send-survey-notification` mantém a autenticação e autorização de gestores dos passos 2 e 4. Um segundo modo, reservado ao Cron, aceita apenas o segredo `DUBRAL_CRON_SECRET` no cabeçalho `x-dubral-cron-secret`. Um segredo incorreto não permite recorrer ao modo normal. O segredo não deve ser incluído no frontend.
- Publicação imediata continua a tentar enviar emails. Questionários futuros são registados como `active` com data futura (regra existente) e o Cron processa-os quando estiverem disponíveis. Rascunhos, modelos, fechados, arquivados e expirados são excluídos. Registos antigos com o valor literal `scheduled` não são ativados por este passo; é necessário rever esses registos antes de qualquer conversão para `active`.
- O mesmo serviço identifica os destinatários e envia **um lembrete por endereço de email e questionário**, nas 24 horas anteriores ao fim, após conclusão dos emails de publicação. Sem prazo de fim não há lembrete. Não se repete o lembrete mesmo que o prazo seja prorrogado. O lembrete usa os destinatários atuais, não uma lista histórica fixa. Para prazos curtos, poderá ser enviado logo no primeiro ciclo posterior à conclusão da publicação.
- Respostas digitais e manuais associadas são consultadas no registo `dubral_response_identity` do passo 10. A função SQL confirma novamente a existência de resposta antes de reservar o envio de lembrete. Uma resposta manual histórica sem associação inequívoca não pode ser identificada por este mecanismo. Uma resposta que chegue depois da reserva mas antes da entrega pode ainda receber o lembrete.
- Cada envio é reservado atomicamente por chave única (questionário + tipo de email + hash SHA-256 do endereço normalizado). O Resend recebe também uma chave de idempotência. O registo persiste além da janela de idempotência do fornecedor. Não guarda o endereço em claro nem conteúdo do email; o hash continua a ser dado pseudonimizado e precisa de política de conservação adequada.
- A resposta HTTP de sucesso do Resend significa **aceitação**, não prova de entrega na caixa de correio. A publicação só é marcada em `notification_sent_at` após aceitação para todos os endereços válidos da seleção atual. Uma publicação sem endereços fica por concluir. O lembrete só fica concluído quando todos os destinatários pendentes foram processados; se não houver pendentes, fica concluído sem enviar. Alterações posteriores de destinatários não reabrem envios concluídos.
- O envio é limitado a 20 novas tentativas por questionário/chamada e cerca de 40 segundos de orçamento por chamada, com limite HTTP por envio de 8 segundos. Uma tentativa em curso pode ultrapassar o orçamento. Cron seleciona até 20 questionários elegíveis por ciclo, com rotação pelo último processamento; a hora de envio não é garantida ao minuto. HTTP 429 interrompe o lote e permite nova tentativa passados cinco minutos, até cinco tentativas. Outros erros explícitos 4xx ficam para revisão; respostas 408, 409, 5xx, falhas de rede e chamadas interrompidas ficam bloqueadas por precaução. Um registo `sending` com mais de dois minutos é reportado como incerto, sem reenvio automático. Não reativar esses registos sem confirmar o estado no Resend. O objetivo é evitar duplicados, mesmo que uma falha possa exigir intervenção manual.
- Questionários ativos históricos com início passado ou sem data ficam excluídos por defeito, porque o código anterior nem sempre registava os envios. Rascunhos e ativos com início futuro ficam autorizados, bem como novos questionários. Mesmo esses registos devem ser revistos antes de ativar o Cron. Não há migração que envie emails por si só.
- O browser não pode modificar os novos metadados de entrega através das operações normais de `anon`/`authenticated`. A tabela de entrega e as RPCs são reservadas ao `service_role`. O antigo componente `ReminderChecker` deixa de ser montado; mantive o ficheiro antigo para a etapa de limpeza. As mensagens do editor distinguem aceites, pendentes e falhas. Não acrescentei notificações internas nem uma página de histórico de emails: não fazem parte deste passo.

## Instalação (primeiro em ambiente de teste)

1. Fazer backup da base de dados e conservar o `.env` local original; o ZIP não inclui credenciais nem `node_modules`. Executar `npm ci` se necessário.
2. Confirmar as migrações dos passos 3, 9, 10 e 11. Verificar no esquema real os tipos/nomes das colunas `surveys.id`, `status`, `start_date`, `end_date`, `notification_sent_at` e a tabela `dubral_response_identity`. Confirmar se existem triggers anteriores de notificações ou lembretes e jobs agendados; reconciliar e desativar os anteriores para que não enviem em paralelo. Aplicar `supabase/migrations/20261214212000_survey_email_automation.sql` uma única vez, seguindo as migrações anteriores. Não substituir nem remover dados existentes.
3. Configurar os segredos existentes `SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `APP_URL` (URL HTTPS correta do site) e adicionar `DUBRAL_CRON_SECRET` (segredo aleatório com pelo menos 32 caracteres, por exemplo gerado localmente com `openssl rand -hex 32`). Nunca colocar valores em `VITE_*`, no ZIP, no Git ou em mensagens públicas. Confirmar o domínio de envio `noreply@dubral.dedyn.io` e os limites da conta Resend. O `SUPABASE_URL` é fornecido ao runtime. Se usar nomes de segredos diferentes, rever a configuração antes de publicar.
4. Publicar a função `send-survey-notification` com o projeto de teste corretamente associado à CLI (`supabase functions deploy send-survey-notification --no-verify-jwt`). A função tem autenticação própria conforme os passos anteriores. Publicar a interface após a migração e a função. Não expor a service role aos utilizadores.
5. Criar os segredos do Vault `dubral_email_function_url` (URL HTTPS completa da função **do ambiente de teste**) e `dubral_email_cron_secret` (o mesmo valor do segredo da Edge Function). Ativar `pg_cron`, `pg_net` e Vault no Supabase caso necessário. Rever os jobs existentes em `cron.job`. Executar opcionalmente `supabase/scripts/activate_survey_email_cron.sql` para agendar a cada cinco minutos. Verificar que o endpoint está acessível com o cabeçalho privado e que o gateway aceita a configuração `verify_jwt=false`; não retirar a validação do segredo.
6. Usar apenas funcionários e endereços de teste. Criar um questionário com início futuro, verificar que não envia antes da hora e que envia após a hora. Confirmar na tabela de entrega e no Resend a aceitação; executar o job de novo e confirmar que não duplica. Criar questionário com fim nas próximas 24 horas; responder digitalmente num utilizador, manualmente noutro e deixar um pendente. Confirmar que apenas o pendente recebe lembrete. Verificar falhas, limites e os casos de histórico antes da produção.
7. Só depois de aprovação dos testes, repetir em produção com os segredos/URLs próprios do ambiente. Não ativar o Cron num clone com credenciais de produção. Para parar o agendamento, `SELECT cron.unschedule('dubral-survey-email-v14');`. O envio imediato continua independente do Cron. Em caso de incidente, desativar também a função ou retirar a chave Resend e rever os pedidos em curso.

## Diagnóstico (SQL Editor administrativo)

```sql
SELECT id, status, start_date, end_date, email_automation_enabled,
       notification_sent_at, email_reminder_completed_at, email_automation_checked_at
FROM public.surveys WHERE is_template IS NOT TRUE;

SELECT survey_key, kind, state, count(*) AS total
FROM public.dubral_survey_email_delivery GROUP BY 1,2,3 ORDER BY 1,2,3;

SELECT survey_key,kind,recipient_key,state,attempts,updated_at
FROM public.dubral_survey_email_delivery
WHERE state IN ('uncertain','failed') OR (state='sending' AND updated_at < now()-interval '2 minutes');

SELECT jobid,jobname,schedule,active FROM cron.job;
```

A revisão de erros é administrativa, não deve consistir em apagar indiscriminadamente o registo de envios. Se o fornecedor confirmar aceitação, reconciliar o estado para `sent`; se comprovar que não houve aceitação, rever manualmente com o administrador a possibilidade de nova tentativa e a chave de idempotência. Não reativar indiscriminadamente questionários históricos; a opção `email_automation_enabled` só deve ser alterada após confirmar envios anteriores. Preservar registos de entrega enquanto houver possibilidade de reenvio do mesmo questionário. Rever acesso e retenção em conformidade com a política de dados da empresa.

## Testes e limitações

- `node --test tests/*.test.cjs` (Node 22; dependências instaladas). Foram adicionados 29 testes Node de lógica/serviço, incluindo concorrência simulada, e novos cenários no teste anterior do endpoint. Total efetivo: 315 testes Node aprovados. O teste de concorrência é uma simulação da reserva, não execução de PostgreSQL.
- A sintaxe JS/JSX e a transpilação TypeScript podem ser verificadas localmente; o SQL e o agendamento não foram executados num PostgreSQL/Supabase real. A validação do esquema, dos privilégios, das políticas RLS, dos triggers existentes, da concorrência real, dos links e dos emails de teste é indispensável. Não foram enviados emails reais nem efetuadas alterações na infraestrutura.
- O build completo permanece por validar; as dependências do arquivo original continham binários Windows. O código do passo não adiciona dependências.
- Referências para a configuração: https://supabase.com/docs/guides/functions/schedule-functions ; https://resend.com/changelog/idempotency-keys .
