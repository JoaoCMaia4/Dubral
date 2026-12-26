# Passo 4 — Unificação das permissões

Versão cumulativa do Passo 03. Não altera o design, não modifica dados nem instala novas dependências.

## Alterações

- `supabase/functions/_shared/permissions.js` é a fonte comum das regras de autorização para React e as funções Edge de convite/notificação. A informação de acesso continua a vir da base de dados, através de `employee_positions → positions → position_permissions → permissions`.
- `src/lib/permissions.js` reexporta as funções partilhadas; `AuthContext.jsx` calcula as permissões a partir do funcionário autenticado, sem estado duplicado de permissões. Descarta respostas de consultas de permissões ultrapassadas e não reutiliza o funcionário associado a outra sessão.
- O menu lateral utiliza o mesmo `hasPermission` do contexto, quer no computador quer no telemóvel. A página de questionários e a de resultados utilizam as regras comuns de propriedade.
- Administradores (`role = admin`) têm acesso total tal como no servidor; a permissão `total` dá acesso total ordinário. A eliminação definitiva de funcionários continua reservada ao papel `admin` (Passo 03), não apenas à permissão `total`.
- `view_all_results` e `view_responses` são tratados como equivalentes; `view_own_results` e `view_own_responses` também. Nenhuma permissão própria é convertida em acesso global. `create_surveys` é uma capacidade de menu derivada das duas permissões explícitas de criação, não uma autorização autónoma.
- Não foram inventadas regras para `view_own_position_responses`: o seu âmbito efetivo deve ser confirmado com a empresa e as políticas RLS antes da implementação.
- `Positions.jsx`: a consulta que inclui permissões deixa de partilhar a mesma chave de cache exata que as consultas simples de cargos. Após alterações bem-sucedidas, o perfil/permissões do utilizador atual são novamente consultados.

## Instalação

1. Fazer cópia de segurança da versão atual e conservar o `.env` local. O ZIP não contém `.env`, `node_modules` ou `.git`.
2. Extrair o projeto completo para uma pasta de teste e repor o `.env` local. Executar `npm ci`, `npm run dev`, `npm run build`.
3. Para testar as regras executar `node --test tests/permissions.test.cjs` (Node 22 recomendado). Executar também `node tests/invite-employee.test.cjs`, `node tests/send-survey-notification.test.cjs` e `node tests/delete-employee.test.cjs`.
4. As funções de convite e notificação agora importam `supabase/functions/_shared/permissions.js`; publicar ambas a partir da raiz do projeto, incluindo a pasta partilhada, primeiro num ambiente de teste: `supabase functions deploy invite-employee` e `supabase functions deploy send-survey-notification` (usar um projeto de teste confirmado, não produção). Preservar os segredos e a configuração de JWT descritos nos passos anteriores. Não é necessário novo SQL para este passo. A migração do Passo 03 continua a ser necessária para a eliminação.
5. Testar com contas reais de teste: administrador, funcionário sem permissões de gestão, gestor de questionários próprios, gestor global, utilizador com permissões de resultados próprias e globais, funcionário com dois cargos. Comparar a visibilidade do menu com as ações permitidas nas páginas; confirmar que as alterações a cargos se refletem após atualização da sessão. Validar também as chaves de permissões existentes na tabela `permissions`.

## Validações e limites

- 26 testes unitários de permissões passaram; 66 testes simulados dos passos anteriores passaram (13 convites, 29 notificações, 24 eliminação). Foram verificadas a sintaxe dos 11 ficheiros JS/JSX/TS alterados/adicionados e a integridade do ZIP. Os testes das Edge Functions usam a função partilhada real e dependências externas simuladas.
- A compilação Vite completa, o Deno/Supabase real e os testes de interface com contas reais não foram executados. Não houve acesso à base de dados nem envio de emails.
- Este passo não implementa proteção geral de rotas, permissões RLS, alterações transacionais de cargos ou revogação instantânea de permissões em outras sessões. O filtro da interface não é um mecanismo de segurança dos dados. A proteção de rotas será tratada no Passo 05 e a autenticação no Passo 06. As políticas RLS têm de ser verificadas separadamente no Supabase, especialmente as que permitem editar cargos, atribuir permissões e editar o papel do funcionário. Não publicar em produção sem essa validação.
