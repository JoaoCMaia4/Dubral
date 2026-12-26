# DUBRAL — Guia de instalação, teste e publicação (Passo 17)

**Estado:** versão cumulativa candidata a publicação, não certificada para produção. Contém o frontend e as três Edge Functions, seis migrações incrementais, testes e documentação dos passos 01–18. Não contém a base de dados inicial, os dados dos funcionários, políticas RLS originais, credenciais, dependências instaladas nem um `dist` compilado. Não foi feita qualquer alteração em produção.

## 1. Antes de começar

- Conservar o ZIP anterior, o repositório, a configuração `.env` e uma cópia de segurança/restauro testado da base de dados, Auth e configuração das funções. Registar o estado de migrações, políticas, triggers e jobs existentes. Não enviar credenciais por email ou chat.
- Usar um projeto Supabase de teste com o esquema real (idealmente dados fictícios ou anonimizados), uma aplicação de teste e um domínio HTTPS de teste. Nunca usar o Resend de produção ou ativar o Cron sobre dados reais para testar.
- Instalar Node.js 22, npm, Git e, se for usada, a CLI Supabase. O lockfile fixa as versões. Confirmar a versão de Node exigida pela Vercel e pelas dependências no ambiente escolhido.

## 2. Instalação local

1. Extrair o ZIP para uma **pasta nova**. Abrir o terminal dentro de `dubral/`, ao lado de `package.json`.
2. Copiar `.env.example` para `.env.local` e preencher `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` do projeto de teste. São parâmetros públicos do frontend; nunca colocar uma chave `service_role`, `RESEND_API_KEY` ou `DUBRAL_CRON_SECRET` no browser. Se já tiver `.env` válido, conservar o original fora do ZIP e verificar que não existem ficheiros `.env.*` conflitantes.
3. Executar:

```sh
npm ci
npm test
npm run lint
npm run build
npm run dev
```

4. Verificar no terminal o URL de desenvolvimento (por defeito http://localhost:5173). Para testar o resultado de produção localmente, usar `npm run preview` depois do build. Se o porto mudar, ajustar as URLs permitidas de recuperação no ambiente de teste.
5. Executar `npm run typecheck` como diagnóstico separado: existem erros de inferência/tipagem de JavaScript/JSX ainda não resolvidos (ver PASSO-17). O comando não gera ficheiros. Não confundir lint e testes com compilação ou verificação de tipos. Executar também `npm audit` num ambiente com acesso ao registry; não usar `npm audit fix --force` sem rever e testar as mudanças.

Não reutilizar `node_modules` do ZIP original Windows. `npm ci` instala as dependências para o sistema atual. Se a instalação falhar, confirmar acesso ao registry, Node e lockfile; não publicar sem resolver. Não existem binários Linux/Windows no ZIP final.

## 3. Supabase: esquema e migrações

**Não criar um projeto vazio esperando que estas migrações instalem todas as tabelas.** Dependem do esquema anterior da DUBRAL. Obter primeiro uma cópia do esquema real e rever RLS com quem administra a base de dados. Executar `supabase/scripts/release_preflight_readonly.sql` no clone: apenas inspeciona metadados. As migrações são incrementais, não foram executadas aqui e não devem ser reaplicadas indiscriminadamente.

Aplicar as migrações em ordem cronológica, só se ainda não estiverem registadas como aplicadas. Se usar SQL Editor manual, coordenar o registo de migrações com a CLI; não misturar os dois métodos sem reconciliar o histórico.

| Ordem | Ficheiro | Objetivo |
|---|---|---|
| 1 | `20261214204000_safe_employee_deletion.sql` | Eliminação transacional e proteção do histórico |
| 2 | `20261214210500_unique_digital_response.sql` | Unicidade digital |
| 3 | `20261214211000_link_manual_responses.sql` | Associação das respostas manuais e unicidade conjunta |
| 4 | `20261214211500_atomic_response_counts.sql` | Contadores transacionais e reconciliação |
| 5 | `20261214212000_survey_email_automation.sql` | Metadados e controlo de envios |
| 6 | `20261226130000_survey_email_quota.sql` | Reserva de quota, fila automática e adiamento seguro de erros 429 |

Rever os documentos PASSO-03, 09, 10, 11, 14 e 18. Verificar números de funcionário duplicados/reutilizados, contas Auth com mais de um funcionário, respostas digitais/manuais duplicadas, histórico sem correspondência, respostas órfãs, triggers antigos e os tipos das colunas. Uma migração pode parar deliberadamente para proteger dados. Nunca apagar respostas para forçar a execução. Resolver os casos com o responsável pelos dados e repetir apenas a migração ainda não aplicada.

Se a CLI estiver instalada, a sequência típica **no projeto de teste** é `supabase login`, `supabase link --project-ref <REF_TESTE>`, `supabase migration list`, `supabase db push --dry-run` e, só após rever a lista, `supabase db push`. Confirmar a referência em todos os comandos. Nunca executar `db reset` sobre uma base com dados úteis. Se a base preexistente não tiver um histórico alinhado, pedir ao administrador que estabeleça a baseline correta antes de `db push`.

## 4. Segurança: validação obrigatória antes de publicar

O ZIP não contém políticas RLS completas. As verificações em React são de experiência de utilização, não uma fronteira de segurança. As Edge Functions verificam autenticação/permissões, mas muitas operações de dados continuam a passar pela Data API. Confirmar **através de contas e tokens de teste não privilegiados**, além dos URLs no navegador:

- `anon` não lê nem altera dados internos. Uma conta autenticada sem funcionário associado não recebe dados.
- Um funcionário só consulta os questionários e respostas a que tem direito, não lê respostas de outros, não envia/edita fora do prazo ou para questionários alheios e não altera `employee_id`, `survey_id`, `created_by_id` nem o seu próprio nível de acesso. Não deve ler respostas manuais de terceiros.
- Um gestor de questionários próprios não lê nem altera resultados alheios. Resultados, exportação, modelos, setores, cargos, relatórios e auditoria respeitam o âmbito autorizado. Verificar especialmente permissões de leitura de diretórios necessárias às estatísticas sem expor dados excessivos.
- Um gestor de funcionários não consegue criar um administrador, promover-se, editar administradores, mudar `auth_user_id` ou atribuir cargos/permissões que excedam o âmbito autorizado. O gestor de cargos não consegue elevar os próprios privilégios através de `employee_positions`, `positions`, `position_permissions` ou `permissions`. A interface do passo 17 restringe o papel admin, mas a delegação de cargos ainda precisa de regra de servidor/RLS aprovada pela empresa. Políticas de perfil também devem restringir campos que o próprio funcionário pode modificar.
- As respostas respeitam o prazo, destinatários, validação do conteúdo e identidade também no servidor; as validações do formulário não bastam. As políticas e, se necessário, RPCs/triggers devem garantir estas regras contra pedidos diretos. Confirmar que os campos derivados de contadores/envios não podem ser alterados pelo cliente.
- `dubral_delete_employee`, `dubral_claim_survey_email`, `dubral_finish_survey_email` e tabelas de registo internas não são acessíveis aos clientes normais; `dubral_my_response_statuses` devolve somente estados do próprio utilizador. Confirmar grants e políticas efetivas, incluindo funções SECURITY DEFINER. Os dados já legíveis por um utilizador podem ser copiados mesmo que não haja botão de exportação.

Se algum teste falhar, bloquear a publicação. Não desativar RLS para resolver erros de permissões. As regras reais dependem do esquema e do modelo de autorização da empresa; não foram inventadas neste ZIP.

## 5. Autenticação e Edge Functions

No painel Supabase de teste, confirmar registo público desativado, política de palavra-passe (mínimo oito caracteres), Site URL e Redirect URLs com o domínio HTTPS autorizado da aplicação e `/reset-password`. Para desenvolvimento, permitir apenas os endereços de teste necessários, como `http://localhost:5173/reset-password`. O `config.toml` é a configuração local, não altera sozinho o projeto cloud. Confirmar configuração SMTP e templates de recuperação, emails de confirmação e alterações de endereço. Testar com contas fictícias.

Configurar no servidor (Edge Functions → Secrets, ou CLI) as variáveis `SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `APP_URL` e `DUBRAL_CRON_SECRET`. `SUPABASE_URL` é fornecido/configurado pelo ambiente. Usar `APP_URL` explícito, HTTPS e correspondente ao ambiente. Sem ele, as funções de convite e notificação recusam executar; não há fallback para produção. Confirmar o domínio de envio `noreply@dubral.dedyn.io`, a configuração do Resend e o ambiente de destino. Gerar um segredo aleatório com pelo menos 32 caracteres para o Cron e guardar no Vault, nunca no browser.

Para a etapa 18, configurar também `RESEND_USAGE_API_KEY` (chave full access do mesmo workspace Resend, exclusivamente nos segredos da função). A chave antiga de envio pode continuar limitada a Sending access. Se `RESEND_API_KEY` já for Full access, pode ser utilizada como fallback; sem acesso a `GET /usage`, os questionários continuam publicados, mas os emails ficam em espera. Ver PASSO-18.

Depois de validar as migrações e segredos no projeto de teste, publicar as três funções e os módulos `_shared` (a CLI usa os imports locais):

```sh
supabase functions deploy invite-employee --no-verify-jwt --project-ref <REF_TESTE>
supabase functions deploy delete-employee --no-verify-jwt --project-ref <REF_TESTE>
supabase functions deploy send-survey-notification --no-verify-jwt --project-ref <REF_TESTE>
```

A configuração `verify_jwt=false` depende das validações internas das funções (token de utilizador, ou segredo do Cron para o modo agendado). Não publicar versões antigas com esta opção. Testar os pedidos não autorizados, com token inválido e com permissões insuficientes. Nunca expor a service role.

## 6. Publicar o frontend na Vercel (primeiro em Preview/teste)

- Associar o projeto Git com a pasta `dubral/` como raiz (ou a pasta que contém `package.json`); substituir a árvore de ficheiros, não apenas copiar por cima do projeto antigo, pois o passo 16 removeu ficheiros. Preservar `.env` fora do Git.
- Framework Vite, install `npm ci`, build `npm run build`, output `dist`, Node 22. Configurar `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` específicos de Preview e de Production; não misturar ambientes. O `vercel.json` existente mantém os rewrites da SPA.
- Confirmar o build nos logs, testar acesso direto às rotas e recuperação de palavra-passe com o URL HTTPS real do ambiente. Verificar que o domínio Preview usado nos links é estável e autorizado.
- Só publicar em produção depois de aprovar as verificações de RLS, migrações, funções, build, fluxos reais e auditoria de dependências. Coordenar a atualização da base de dados, funções e frontend numa janela de manutenção: versões antigas do site não devem continuar a escrever contadores ou respostas segundo o modelo anterior. Fazer backup/restauro testado antes da mudança.

## 7. Ativar os emails automáticos (último)

Seguir PASSO-14 e PASSO-18. Rever jobs antigos, habilitar `pg_cron`, `pg_net` e Vault, configurar `dubral_email_function_url` e `dubral_email_cron_secret` no Vault (do ambiente respetivo). Executar `supabase/scripts/activate_survey_email_cron.sql` somente após testes com destinatários fictícios. Confirmar agendamento e estado dos envios. Desativar, se necessário, com `SELECT cron.unschedule('dubral-survey-email-v14');`. Aceitação pelo Resend não significa entrega efetiva. Não apagar registos de envio para tentar reenviar indiscriminadamente.

## 8. Aceitação funcional — checklist antes de produção

- [ ] Instalação limpa, `npm test`, `npm run lint`, `npm run build` aprovados; auditoria de dependências revista. Rever diagnósticos de tipo e quaisquer riscos residuais.
- [ ] Auth: convite válido, sem conta associada, duplicação, início/encerramento, reset expirado/consumido, alteração de email com confirmação; duas sessões independentes.
- [ ] Contas de teste: administrador, gestor global, gestor próprio, funcionário normal, sem permissões; testar URLs e Data API diretamente com os tokens de cada conta. Verificar tentativa de promoção de papéis e cargos.
- [ ] Gestão: criar/editar funcionário e cargos, falhas parciais, setores/cargos associados, eliminação com/sem histórico e eliminação da própria conta bloqueada.
- [ ] Questionários: criar, agendar, duplicar, reutilizar modelos, opções vazias, escala 0–10, todos os destinatários e segmentação, edição de publicado, encerramento, histórico.
- [ ] Respostas: nove tipos de perguntas, obrigatórias, prazo, identidade, edição, dupla submissão em dois dispositivos, colisão digital/manual, eliminação, contador consistente após concorrência.
- [ ] Estatísticas: cálculo para destinatários distintos, manuais, zero, perguntas opcionais/múltiplas, grupos com vários cargos, meses vazios, registos históricos não ligados.
- [ ] Excel/CSV: colunas escolhidas, autorização, zeros iniciais XLSX, texto potencialmente interpretado como fórmula, caracteres portugueses, estatísticas iguais ao site.
- [ ] Emails: publicação imediata e agendada, URL correta, não duplicação, lembrete de 24h, excluir quem respondeu, erros do fornecedor e limites de envio. Apenas endereços de teste.
- [ ] Navegador em desktop e telemóvel: login, formulários, navegação, mensagens, acessibilidade básica e tratamento de falhas de rede. Rever desempenho real e a atualização entre sessões.
- [ ] Verificar backups, retenção dos dados, monitorização e plano de resposta a incidentes. Obter aprovação do administrador da DUBRAL antes de trocar para produção.

## 9. Reversão e limitações

Conservar a versão anterior e o backup; um rollback da Vercel **não** reverte a base de dados. Como os passos 09–14 mudam regras de escrita, não voltar a uma interface antiga sobre o esquema novo sem compatibilidade confirmada. Se houver incidente, suspender envios/Cron, impedir novas escritas se necessário, investigar e recuperar de forma coordenada com o administrador sem perder respostas recebidas entretanto. Não executar scripts destrutivos nem eliminar migrações já aplicadas.

O passo 17 corrigiu mensagens de criação, proteção do papel admin na interface e configuração explícita de URLs de email. Criação/edição de funcionários e atribuição de cargos ainda usam várias operações API; falhas parciais requerem reconciliação e não há reenvio automático do convite. A compilação integral, dependências de instalação limpa, migrações, RLS, emails e testes em produção permanecem por validar. A avaliação detalhada encontra-se em PASSO-17.md.


A etapa 18 introduz a estimativa de envio no editor, reserva de 20 emails e processamento automático da fila. Ler `PASSO-18.md` para configuração, resultados dos testes e limites da reserva.
