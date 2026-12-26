# Passo 12 — Estatísticas e relatórios

## Alterações

- `src/lib/report-statistics.js`: funções puras de participação, estatísticas de perguntas, histórico mensal e consultas paginadas.
- `src/pages/Reports.jsx`: partilha da lista paginada de questionários, respostas digitais e manuais, taxas por setor/cargo, carregamento e tratamento de erros de todas as consultas. Os resultados agregados não consultam o conteúdo das respostas.
- `src/pages/SurveyResults.jsx`: indicadores de destinatários, respostas distintas, pendentes e participação; contagem efetiva por pergunta, incluindo zero; seleção múltipla com gráfico de barras e percentagem por respondente. Consultas de setores e cargos paginadas, com chaves de cache distintas de outras consultas. Mensagens para erros e questionários inexistentes.
- `tests/report-statistics.test.cjs`: 22 testes Node adicionais.

## Definições dos indicadores

1. Total de respostas: número de registos digitais e manuais associados aos questionários não modelo devolvidos pela consulta (inclui registos de questionários arquivados e manuais por associar). Não é uma contagem de pessoas distintas. Registos órfãos não entram neste total.
2. Participação por questionário = destinatários atuais distintos com resposta / destinatários atuais distintos. Respostas manuais sem identificador associado, respostas de pessoas fora do público atual e duplicados não aumentam o numerador. Sem destinatários, a taxa é indefinida (—), não 0%.
3. Taxa média global: média aritmética simples das taxas dos questionários ativos ou encerrados cujo início já ocorreu e com pelo menos um destinatário. Rascunhos, modelos, agendados e arquivados ficam fora desta taxa; o arquivo não distingue se o questionário chegou a ser publicado. Mantém-se o âmbito original ativo/encerrado dos relatórios. A taxa individual continua disponível para questionários arquivados.
4. Taxas por setor/cargo: oportunidades de resposta satisfeitas / oportunidades elegíveis, somadas nos mesmos questionários. Uma pessoa pode integrar vários cargos, pelo que as percentagens não são parcelas de um total. Setores/cargos sem oportunidades são omitidos, mas os que têm oportunidades e zero respostas permanecem no gráfico. Os grupos refletem as associações atuais, não as existentes na data histórica.
5. Mantém-se a seleção de destinatários atual do passo 7, sem introduzir um novo filtro de estado ou permissão de resposta. O indicador separado de funcionários ativos mantém a regra anterior (estado ativo ou sem estado). Não foi presumida a existência de uma coluna `status` no esquema: a consulta de funcionários preserva `select(*)` do original.
6. Histórico: seis meses de calendário, incluindo o mês atual, em ordem cronológica e com meses sem atividade a zero, no fuso Europe/Lisbon. Conta criação, não publicação, de questionários não modelo.
7. Estatísticas das perguntas: apenas registos com valores preenchidos; zero é válido. Cada opção é contabilizada no máximo uma vez por resposta. Nas caixas de seleção o denominador é o número de registos que responderam à pergunta; percentagens podem somar mais de 100%. Os gráficos utilizam os registos de resposta visíveis, incluindo manuais e históricos, e não apenas os destinatários atuais.

## Instalação

Substituir o código pela versão cumulativa do passo 12, mantendo o `.env` local e as configurações de produção. Não há novas dependências nem migração SQL neste passo. As migrações dos passos 3, 9, 10 e 11 continuam necessárias quando aplicáveis e devem ser testadas numa base de dados de teste antes da publicação. Executar `npm ci`, `npm run build` e `node --test tests/*.test.cjs` com Node compatível. Não publicar sobre uma base de dados sem as migrações necessárias.

## Validação realizada

- 266 testes Node aprovados (244 anteriores + 22 novos), sem falhas.
- Sintaxe dos três ficheiros de aplicação alterados/adicionados validada com parser Babel.
- Os testes usam dados fictícios ou simulações, sem contactar o Supabase real.

## Validação recomendada antes de produção

- Criar questionário de teste para um setor de 20 pessoas de uma empresa com 100 funcionários; registar 15 respostas digitais e 3 manuais associadas: taxa de 90%, 2 pendentes. Confirmar que os totais individuais e globais são coerentes.
- Confirmar que um funcionário com dois cargos é contabilizado uma vez por questionário e uma vez em cada cargo aplicável.
- Confirmar valores zero e negativos nas escalas, opções com vários valores, perguntas opcionais sem respostas e gráficos com meses vazios.
- Confirmar erros de leitura, ausência de destinatários, mudança de cargos/setores, e relatórios com mais de 1.000 registos. A paginação pressupõe limite do servidor de pelo menos 200 linhas; consultas independentes não constituem um snapshot transacional durante alterações concorrentes.
- Validar as políticas RLS para permitir a leitura integral necessária aos gestores autorizados e impedir acesso não autorizado. Uma política que filtre silenciosamente registos pode produzir indicadores incompletos; não há como certificar a cobertura apenas pelo cliente.
- Compilação integral e testes visuais em navegador não realizados nesta etapa. Não há alterações ao Supabase real. As regras de exportação permanecem para o passo 13, e os filtros avançados não foram introduzidos nesta etapa.
