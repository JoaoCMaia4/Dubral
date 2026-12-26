# Passo 15 — Otimização das consultas e da cache

Base: `DUBRAL_Passo_14.zip`. Alterações cumulativas. Sem alterações SQL, novas dependências ou alterações de design.

## Alterações

- `src/lib/data-queries.js`: consultas reutilizáveis de contagem exata (`head: true`, sem descarregar linhas), catálogos resumidos (`id,name`), diretório de funcionários com projeção explícita e paginação de 200 registos, e invalidação das consultas dependentes. A ordenação inclui o ID como desempate.
- Dashboard e Configurações: partilham a chave `[tabela, 'count']`; não reutilizam a cache de registos de funcionários. Os totais de erro/carregamento aparecem como indisponíveis e não como zero. Os totais continuam sujeitos à visibilidade das políticas RLS.
- Funcionários: diretório separado de contagens e destinatários; consulta apenas os campos usados na página e as relações necessárias; paginação; erros de consulta visíveis. A edição do funcionário autenticado atualiza o contexto de autenticação.
- Setores e Cargos: as listas administrativas mantêm os campos necessários à edição e são paginadas. Os catálogos resumidos são partilhados pelos formulários e relatórios. A alteração de um catálogo invalida também as relações de funcionários, resultados e verificações de rota.
- Layout e Perfil: removida a consulta global dos cargos; o perfil utiliza os dados do funcionário já carregados pela autenticação, incluindo setor e cargos. A consulta de notificações pede apenas as colunas utilizadas e conserva o limite de 20. Os nomes do perfil refletem a última consulta da sessão, não uma subscrição em tempo real.
- `src/lib/survey-list.js`: lista partilhada pelo Dashboard, Questionários, Relatórios e seleção de origem dos Modelos; modelos paginados separadamente. A lista de origem é consultada apenas quando a janela de guardar modelo abre. Removido o antigo limite de 100 questionários de origem. São apresentados erros em vez de listas vazias nesses casos.
- Cache: 30 segundos de frescura para contagens e catálogos resumidos e 15 segundos para a lista partilhada de questionários. Isto evita novos pedidos quando a consulta é reutilizada nesse intervalo. As mutações existentes invalidam os prefixos das chaves. A cache continua isolada por conta. Os controlos de rota, autorização e submissão não recebem estas novas janelas de frescura.

## Testes

`node --test tests/*.test.cjs`: 327 testes aprovados (315 anteriores + 12 novos), com Node v22.16.0 e as dependências do arquivo original disponibilizadas localmente. Os novos testes verificam contagem sem linhas, propagação de erros, paginação superior a 1.000 registos, ordenação, isolamento de chaves, modelos e reutilização/invalidação com a biblioteca TanStack Query real e um Supabase simulado. O parser Babel validou todos os 102 ficheiros JS/JSX em `src`. Não foi feita compilação integral, teste de navegador nem medição de latência em produção.

## Instalação

1. Extrair o projeto para uma pasta de teste; conservar o `.env` local e os segredos do servidor fora do ZIP. Instalar as dependências com `npm ci` caso necessário.
2. Executar `node --test tests/*.test.cjs` e `npm run build` no ambiente de desenvolvimento.
3. Testar com contas autorizadas e não autorizadas: navegar Dashboard -> Funcionários -> Dashboard; confirmar os totais e as relações; navegar entre relatórios/formulários; verificar no separador Network que os catálogos frescos não são consultados novamente; criar/editar/eliminar setores/cargos/funcionários de teste e verificar a atualização da cache; testar modelos, incluindo listas grandes.
4. Não é necessária nova migração SQL neste passo. As migrações e configurações dos passos anteriores continuam necessárias. Não ativar Cron ou enviar emails reais durante os testes.

## Limitações

- As contagens são exatas para os registos visíveis ao utilizador (RLS), não necessariamente para a totalidade da empresa. Não foi possível confirmar o esquema, índices, permissões de coluna ou políticas reais do Supabase. As projeções utilizam campos já referenciados na aplicação.
- As janelas de frescura não são uma garantia de atualização em tempo real; mudanças de outros utilizadores podem só aparecer numa nova consulta, e a atualização ao focar a janela mantém a configuração anterior. Os dados do perfil são os da última consulta da sessão. As verificações de autorização e os pedidos de gravação mantêm as validações anteriores.
- A paginação por offset preserva a ordenação, mas não garante um snapshot consistente se forem inseridos/eliminados registos durante a leitura; mantém a convenção de 200 linhas (o limite da API deve ser pelo menos 200).
- As listas administrativas continuam a carregar todas as páginas para preservar a pesquisa e os filtros existentes; ainda não se implementou paginação visual/virtualização nem consultas específicas no servidor para os relatórios. O número de pedidos de uma lista grande pode aumentar, em troca de não truncar registos.
- Não foram criados índices SQL sem conhecer o esquema real, nem alteradas as políticas RLS. Não é possível quantificar a melhoria de velocidade sem medir a aplicação real. A validação final continua reservada ao passo 17.
