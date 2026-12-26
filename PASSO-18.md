# Passo 18 — Gestão automática de emails e quotas

## Objetivo

A DUBRAL tem 96 funcionários e utiliza o plano gratuito Resend (100 emails/dia, 3000/mês). O administrador não deve voltar no dia seguinte para completar o envio. A publicação do questionário e as notificações são operações distintas: os destinatários podem responder desde a data de início, mesmo quando ainda não receberam email.

## Comportamento implementado

- Um único aviso no editor do questionário, junto aos botões Guardar/Publicar: destinatários com email, estimativa para o período atual, restantes em espera e horário sugerido. Não existe painel novo nem é obrigatório agendar.
- O servidor consulta `GET https://api.resend.com/usage`, incluindo o consumo total da conta e as datas reais de renovação diária e mensal (não assume meia-noite de Lisboa). A capacidade apresentada é uma estimativa, não uma promessa de entrega.
- A política DUBRAL limita as notificações de questionários e lembretes a 100 emails/dia e 3000/mês (ou ao limite real se inferior), deixando 20 da quota diária e 20 da quota mensal para operações essenciais. A reserva diária reduz-se naturalmente se emails de outras origens já tiverem consumido parte da quota. Com 96 destinatários, consumo inicial zero e saldo mensal suficiente: até 80 no primeiro período, 16 no seguinte. Se já tiverem sido consumidos 20 no dia, até 60 agora e 36 em espera.
- Quando existe capacidade parcial e o saldo mensal é suficiente, é sugerido publicar cerca de 30 minutos antes da renovação diária para reduzir a distância entre notificações. A sugestão não altera a data de publicação; se não houver capacidade, indica a próxima renovação relevante. Se o prazo terminar antes da renovação, apresenta um aviso. As datas são apresentadas em Europe/Lisbon. A disponibilidade pode mudar entretanto.
- O registo persistente de envios do passo 14 e os questionários ativos constituem a fila: os destinatários ainda não registados como enviados são retomados pelo Cron a cada cinco minutos, em lotes de até 20 por questionário e execução. Não é necessário manter o site aberto. O lote pode ser inferior devido ao limite de tempo, erros, outros envios, respostas ou disponibilidade.
- A nova migração acrescenta uma tabela privada com limites contabilizados por período e RPCs reservadas à `service_role`. Um bloqueio transacional serializa as reservas para que publicações concorrentes não gastem o mesmo saldo local. Cada tentativa reserva capacidade de forma conservadora (incluindo resultados incertos e rejeições); os valores locais são comparados com o consumo comunicado pelo Resend. Os contadores reiniciam quando a API indica um novo período.
- Erros explícitos 429: os emails ficam em estado retry com data de nova tentativa; o limite de cinco tentativas não é consumido por essas rejeições. Se o fornecedor indicar quota diária/mensal, o destinatário aguarda a renovação real; para excesso de pedidos por segundo, respeita-se Retry-After (mínimo 5 min). O restante lote fica em espera. Erros de rede ambíguos, 408/409/5xx e estados `uncertain` não são reenviados cegamente (risco de duplicação); erros definitivos ficam para revisão. Os estados anteriores `failed`/`uncertain` não são reabertos pela migração.
- Respostas digitais e manuais já associadas ao funcionário são verificadas no servidor antes de reclamar a notificação. Questionários fechados/expirados não continuam a receber novas notificações. Mantêm-se as chaves de idempotência e a tabela de entregas anteriores. A fila segue os destinatários elegíveis atuais, não uma fotografia histórica de endereços.
- Se não for possível consultar a quota (chave inválida/restrita, indisponibilidade, resposta não reconhecida), o sistema não arrisca consumir a reserva: publica o questionário e adia as notificações até a quota poder ser confirmada. O aviso informa que não existe estimativa. O Cron reporta `quota_available` na resposta.

## Instalação (primeiro em teste)

**Não é suficiente atualizar apenas a Vercel.** As alterações incluem código React, uma migração SQL e a Edge Function. Não alterar DNS ou remetente. Não é necessário mudar o plano do Resend.

1. Fazer backup/restauro testado da base de dados e conservar a versão anterior. Validar as etapas 01–17 e o esquema real, em particular a migração de automação de emails do passo 14. Consultar GUIA_INSTALACAO.md.
2. No Resend, na equipa que envia os emails da DUBRAL, confirmar acesso a [API Keys](https://resend.com/api-keys). Se a chave de envio atual já tiver Full access, pode ser usada como fallback. Caso contrário, criar uma chave separada Full access para a consulta de quota. A API atual exige Full access: https://resend.com/changelog/account-usage-api. Não substituir nem revogar a chave antiga de envio ou SMTP sem necessidade.
3. No Supabase → Edge Functions → Secrets, guardar a nova chave com o nome `RESEND_USAGE_API_KEY`. Nunca colocá-la no `.env` do frontend, Vercel, código, Git ou chat. Manter `RESEND_API_KEY`, `SERVICE_ROLE_KEY`, `APP_URL` e `DUBRAL_CRON_SECRET` já configurados. Testar a consulta com uma conta gestora, sem enviar emails reais.
4. Suspender temporariamente o Cron em caso de atualização de produção e evitar publicações enquanto se substitui a função. Aplicar `supabase/migrations/20261226130000_survey_email_quota.sql` uma única vez, depois das cinco migrações anteriores. Não reaplicar migrações já registadas. Se for usada a CLI, rever `supabase db push --dry-run` e apontar para a referência de teste antes de `supabase db push`. A migração não envia emails nem elimina históricos.
5. Publicar a função, a partir da pasta que contém `supabase/`:

   ```sh
   supabase functions deploy send-survey-notification --no-verify-jwt --project-ref <REF_TESTE>
   ```

   Esta função preserva as validações internas de token/permissão e segredo do Cron. Os imports locais em `_shared` são incluídos pela CLI. Se esta for a primeira atualização a partir de uma versão anterior à etapa 17, seguir o guia para as restantes funções.
6. Confirmar que o Cron `dubral-survey-email-v14` está ativo a cada cinco minutos e aponta para a função atualizada; usar o script `supabase/scripts/activate_survey_email_cron.sql` apenas se ainda não estiver configurado. Evitar jobs duplicados. A configuração existente pode ser reutilizada.
7. Na pasta nova, instalar `npm ci`; executar `npm test`, `npm run lint`, `npm run build`. Publicar a interface Vercel Preview apontada para a base de teste. Validar a página de publicação, a contagem de destinatários e a quota real. Depois dos testes, coordenar os mesmos passos em produção e reativar o Cron.

## Testes de aceitação em staging

- Com saldo total, o aviso de 96 destinatários mostra até 80 e 16 em espera. Com saldo inferior, o aviso ajusta os números. Agendar para futuro não promete o saldo de hoje. Confirmar o horário sugerido em Lisboa, também durante a hora de verão.
- Simular quota esgotada diária e mensal: publicar sem perder o questionário; confirmar que a fila não gasta as tentativas e retoma após renovação. Não gastar quota real apenas para simular este cenário; usar mocks ou um ambiente dedicado com dados fictícios.
- Validar as RPCs e a atomicidade em transações simultâneas na base de teste. Confirmar que as novas funções/tabela são inacessíveis a `anon` e `authenticated` (incluindo pedidos diretos). `dubral_survey_quota_remaining` só deve ser chamado pelo servidor.
- Testar respostas registadas durante a espera, encerramento, repetição do Cron, erro 429, resposta ambígua, chave de quota em falta e convites/recuperação de palavra-passe com endereços de teste. Consultar o histórico Resend e o registo privado de entregas; aceitar pelo Resend não significa entregar na caixa de correio.

## Limitações

- A reserva é uma margem de segurança, não uma garantia de autenticação: o Supabase Auth/SMTP e convites usam caminhos próprios. É necessário confirmar que pertencem à mesma equipa Resend e que o volume de emails essenciais não ultrapassa a reserva. Outros serviços/receções podem consumir quota simultaneamente; a API pode reportar o consumo com atraso. Os contadores locais conservadores podem adiar alguns envios mesmo se o fornecedor ainda tiver margem. Não há prioridade preemptiva sobre emails já submetidos. O limite do plano continua a aplicar-se.
- O processamento exige Cron ativo, funções e migração instaladas e uma chave autorizada para consultar a quota. Não há garantia de entrega até ao dia seguinte se houver novas publicações, quota mensal esgotada, erros definitivos/ambíguos ou prazo encerrado. Os emails pendentes não são enviados após encerramento do questionário.
- 352 testes Node aprovados com mocks, incluindo cenário 80+16 sem duplicação, erros 429 e preview protegido. ESLint sem erros. A compilação completa foi tentada, mas as dependências fornecidas no ZIP inicial eram Windows e faltava `@rollup/rollup-linux-x64-gnu` neste ambiente. O novo ZIP exclui `node_modules` e `dist` para permitir instalação limpa. A migração SQL, os testes de concorrência em PostgreSQL, as políticas RLS efetivas e os envios reais ainda têm de ser validados no Supabase/Resend de teste. Não foram efetuadas operações em produção.
