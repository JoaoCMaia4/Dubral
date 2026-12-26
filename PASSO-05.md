# Passo 5 — Proteção do acesso às páginas

Versão cumulativa do Passo 04, sem alterações de design geral, sem dependências novas nem alterações SQL adicionais. O código foi testado localmente; não foi publicado nem ligado à base de dados real.

## Regras aplicadas

- Todas as rotas privadas exigem sessão autenticada e um registo de funcionário cujo `auth_user_id` corresponde à conta atual. A ausência do registo (incluindo falha na consulta) bloqueia o acesso; o utilizador pode tentar novamente ou terminar sessão. As páginas de login, recuperação e ativação continuam públicas.
- `src/lib/route-access.js` centraliza as regras de acesso às páginas, utilizando o sistema de permissões do Passo 04. `src/components/RouteAccess.jsx` impede a montagem de páginas não autorizadas; mantém o contexto do AppLayout e verifica os recursos na base de dados antes de montar páginas de questionários. Erros, registos inexistentes e consultas suspensas não dão acesso. São consultados apenas os campos necessários à verificação.
- Funcionários: `manage_employees`; setores: `manage_sectors`; cargos: `manage_positions`; modelos: `manage_templates`.
- Criar questionário: `create_own_surveys` ou `create_all_surveys`. Editar: autorização global ou autorização de questionários próprios com validação do criador. Resultados: autorização global ou autorização própria com validação do criador. Os endereços `/reports` e `/results` requerem autorização global de resultados, pois os relatórios agregam dados de toda a empresa.
- Configurações: `manage_system` dá acesso aos totais do sistema (consultas de contagem, sem carregar dados completos de funcionários); `view_audit_log` dá acesso à auditoria. As duas secções são independentes, e a autorização de uma não permite consultar a outra. Os nomes foram confirmados no ficheiro de permissões original (anterior ao Passo 04).
- Responder: exige `respond_surveys` e que o questionário esteja ativo, dentro do prazo, não seja modelo e se destine ao funcionário (todos, setor, cargo ou funcionário específico). As respostas próprias anteriores continuam consultáveis em modo de leitura mesmo quando já não se pode responder. Foram ajustados os botões e a validação mínima de submissão para impedir que o modo histórico seja editável. O Passo 07 continuará a tratar os filtros dos destinatários e o Passo 09 a validação completa das respostas.
- Respostas manuais: exige permissão global de resultados, tal como o botão de inserção já exigia. A edição passa também a exigir essa permissão e verifica se o identificador da resposta pertence ao questionário indicado. A leitura e atualização da resposta manual usam os dois identificadores. Não foi inventada uma nova permissão de escrita nem ampliado o âmbito das permissões de resultados próprias.
- A cache do TanStack Query passa a ser instanciada por conta autenticada, evitando a reutilização da cache de outro utilizador numa mudança de conta na mesma aplicação. O Router mantém-se estável durante as mudanças de conta.
- Mantém-se a decisão do Passo 04 sobre `view_own_position_responses`: o seu âmbito não foi presumido nem ampliado.

## Ficheiros alterados/adicionados

`src/App.jsx`, `src/lib/route-access.js`, `src/lib/query-client.js`, `src/components/ProtectedRoute.jsx`, `src/components/RouteAccess.jsx`, `src/components/UserNotRegisteredError.jsx`, `src/pages/Settings.jsx`, `src/pages/SurveyRespond.jsx`, `src/pages/ManualSurveyResponse.jsx`, `src/pages/SurveyResults.jsx`, `src/pages/Surveys.jsx`, `src/pages/Dashboard.jsx`, `tests/route-access.test.cjs` e este documento.

## Instalação e validação

1. Conservar uma cópia da versão anterior e o `.env` local. Extrair o ZIP para uma pasta de teste, repor o `.env`, executar `npm ci`, `npm run dev` e `npm run build`.
2. Usar Node 22 e executar `node --test tests/route-access.test.cjs tests/permissions.test.cjs`; correr também `node tests/invite-employee.test.cjs`, `node tests/send-survey-notification.test.cjs` e `node tests/delete-employee.test.cjs`.
3. Antes de publicar, testar no navegador com contas distintas: sem sessão, conta sem funcionário, funcionário comum com permissão de resposta, gestor de questionários próprios, gestor global, gestor de resultados próprios, gestor global de resultados, gestor de configurações e auditor separado. Introduzir diretamente os URLs privados; testar também a troca de ID do questionário e de resposta manual, estados/datas, histórico próprio e mudança de conta no mesmo navegador. Confirmar que os cargos normais têm `respond_surveys` quando devem poder responder. Confirmar que a leitura dos metadados dos questionários e das respostas próprias é compatível com as políticas RLS reais.
4. Nenhuma função Edge ou migração SQL nova é necessária para o Passo 05. Se os passos anteriores ainda não tiverem sido publicados, continuar a seguir as respetivas instruções, incluindo a migração do Passo 03.

## Resultados dos testes locais

- 41 testes novos de regras de acesso e consultas simuladas; 26 testes de permissões do Passo 04, 13 de convite, 29 de notificação e 24 de eliminação: 133/133 aprovados.
- Verificação de sintaxe por transpileModule do TypeScript dos 12 ficheiros de aplicação modificados/adicionados: concluída.
- As verificações não equivalem a testes de interface, compilação Vite completa, Deno real ou testes de integração com Supabase. Esses testes não foram realizados neste ambiente. Não foram instaladas dependências de projeto nem utilizado o `.env` real.

## Limites de segurança

Este passo protege a navegação na aplicação e impede que componentes sejam montados sem autorização. Não substitui autorização no servidor nem políticas RLS: o cliente pode ser modificado e chamadas à API podem ser realizadas independentemente da interface. É indispensável verificar a autorização de cada SELECT/INSERT/UPDATE/DELETE no Supabase, incluindo a edição de funcionários, atribuição de cargos, alteração do papel, questionários, respostas e auditoria. As políticas reais não estão no ZIP; não publicar em produção sem as validar. A revogação imediata de permissões em outras sessões e o ciclo de autenticação serão revistos no Passo 06. As verificações de datas/atribuições feitas no cliente não constituem validação transacional no servidor. Nenhum dado real foi alterado.
