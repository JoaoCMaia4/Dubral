# Passo 11 — Contadores de respostas

Versão cumulativa do Passo 10. Design, dependências e dados de produção não alterados.

## Problema e solução

A inserção digital efetuava um segundo pedido do navegador para incrementar `surveys.response_count`; respostas manuais e eliminações não tinham atualização equivalente. A nova migração `supabase/migrations/20261214211500_atomic_response_counts.sql` recalcula os totais históricos e instala triggers transacionais nas duas tabelas. Uma inserção incrementa em 1; uma eliminação decrementa em 1; editar a resposta ou ligar uma resposta manual antiga ao funcionário não altera o total. Uma transferência digital entre questionários decrementa o anterior e incrementa o novo; as transferências manuais continuam bloqueadas pelo Passo 10. As atualizações usam aritmética na linha do questionário, não leitura e escrita no navegador, evitando incrementos perdidos em pedidos concorrentes. Um erro SQL reverte a operação inteira. As operações concorrentes podem ser abortadas pelo PostgreSQL (por exemplo, deadlock ou serialização), devendo ser repetidas após recarregar e verificar os dados.

O contador representa o **número de registos de resposta digitais e manuais**, incluindo respostas históricas manuais sem funcionário associado. Não representa o número de destinatários elegíveis que responderam. Respostas sem `survey_id` não são atribuídas a nenhum questionário. Os relatórios e taxas de participação serão corrigidos no Passo 12; não foram reestruturados neste passo. A proteção contra duplicados depende das migrações 09/10 e da revisão de históricos não associados. As páginas de respostas invalidam agora as mesmas consultas de cache (incluindo os relatórios e a proteção de rotas) após alterações; isto não é sincronização em tempo real entre dispositivos.

A alteração direta do contador é bloqueada pelo trigger de proteção; a função privilegiada atualiza apenas o contador do questionário afetado. A criação de novos questionários exige contador inicial zero. `TRUNCATE` das tabelas de respostas é bloqueado porque contornaria os triggers de linha e o registo de identidades do Passo 10. Não desative os triggers em operações normais. A eliminação na interface exige confirmação do ID devolvido pela base de dados; continua dependente de autorização RLS e de SELECT sobre o registo eliminado.

## Instalação — primeiro em ambiente de teste

1. Faça uma cópia de segurança da base de dados e do código. Verifique o esquema real, tipos das colunas, chaves estrangeiras, RLS e funções existentes. Não execute alterações diretamente em produção sem ensaiar.
2. Aplique/valide as migrações dos passos 03, 09 e 10, por ordem, caso ainda não estejam instaladas. Não volte a executar migrações já aplicadas. Se o Passo 10 tiver históricos duplicados ou números reutilizados/ambíguos, resolva-os primeiro sem apagar dados automaticamente.
3. Antes do Passo 11, inventarie triggers e funções já existentes:

```sql
SELECT c.relname, t.tgname, pg_get_triggerdef(t.oid), pg_get_functiondef(t.tgfoid)
FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
WHERE t.tgrelid IN ('public.surveys'::regclass,'public.survey_responses'::regclass,'public.manual_survey_responses'::regclass)
AND NOT t.tgisinternal;
```

   Confirme também jobs, RPCs, funções externas ou integrações que escrevam `response_count`. A migração deteta triggers ativos que mencionam diretamente esse campo e interrompe-se, mas não consegue detetar todas as chamadas indiretas. Não desative triggers de segurança ou identidade para resolver um conflito; reveja a sua função primeiro. O owner da função SECURITY DEFINER deve ter as permissões necessárias para atualizar o contador sob as políticas RLS efetivas, incluindo se houver FORCE ROW LEVEL SECURITY.
4. Numa janela de manutenção sem submissões, execute o ficheiro SQL do Passo 11 através das migrações do Supabase ou SQL Editor. Usa transação, bloqueios de escrita e `lock_timeout` de 5 segundos; se houver erro, não force nem prossiga com a publicação. O contador fica NOT NULL, com default 0 e restrição de não negatividade. A migração não elimina respostas e aborta se detetar respostas com survey_id não nulo mas sem questionário correspondente. Não a execute duas vezes.
5. Publique o código do Passo 11 em conjunto com a migração: **não mantenha clientes antigos a executar o incremento pelo navegador**, nem publique o código novo antes dos triggers. Clientes antigos podem mostrar avisos de falha do contador apesar de a resposta ter sido guardada. Peça aos utilizadores que atualizem o navegador e teste criação, cópia, edição e eliminação de questionários e ambas as formas de resposta. Conserve o .env local e siga as instruções dos passos anteriores para as Edge Functions.
6. Verifique a consistência com esta consulta (deve devolver zero linhas):

```sql
WITH counts AS (
  SELECT survey_id, sum(n) AS total FROM (
    SELECT survey_id, count(*) AS n FROM public.survey_responses GROUP BY survey_id
    UNION ALL
    SELECT survey_id, count(*) AS n FROM public.manual_survey_responses GROUP BY survey_id
  ) r GROUP BY survey_id
)
SELECT s.id, s.response_count, coalesce(c.total,0) AS expected
FROM public.surveys s LEFT JOIN counts c ON s.id=c.survey_id
WHERE s.response_count IS DISTINCT FROM coalesce(c.total,0);
```

7. Valide com duas contas e sessões simultâneas num questionário de teste: inserção digital/manual, eliminação de cada tipo, edição sem alteração do total, tentativa duplicada, rollback e tentativa de escrever diretamente o contador. Confirme a consulta de consistência após cada cenário. A RLS deve impedir acesso e alterações indevidas aos questionários e respostas; os triggers não substituem essa autorização.

## Testes locais efetivamente executados

`node --test tests/*.test.cjs`: 244 testes Node aprovados, zero falhas (235 anteriores, incluindo testes atualizados da submissão digital, e 9 novos). Os 9 novos incluem 6 testes simulados de cache/eliminação e 3 verificações estáticas do SQL; não são testes reais do PostgreSQL. Sintaxe JS/JSX dos 5 ficheiros de aplicação alterados ou adicionados verificada com Babel Parser. A contagem anterior de 298 referia-se a testes e cenários agrupados; aqui é apresentado o número efetivo de testes Node executados, para ser reproduzível.

O ficheiro `tests/response-count.integration.sql` contém um teste de integração opcional para uma base PostgreSQL descartável vazia denominada `dubral_test_counts`, com um esquema mínimo e roles de teste. Não foi executado neste ambiente, que não dispõe de PostgreSQL. Não o execute no Supabase real; não testa as políticas RLS ou todas as migrações anteriores. A compilação integral Vite e a validação em produção continuam pendentes. Não foram efetuadas operações na base de dados real.

## Ficheiros

- `src/lib/survey-response.js`: remove incremento pelo cliente.
- `src/lib/response-cache.js`: invalidação centralizada e confirmação de eliminação.
- `src/pages/SurveyRespond.jsx`, `ManualSurveyResponse.jsx`, `SurveyResults.jsx`: atualização consistente das consultas.
- `supabase/migrations/20261214211500_atomic_response_counts.sql`: correção transacional.
- `tests/survey-response.test.cjs`, `tests/response-count.test.cjs`, `tests/response-count.integration.sql`: testes e verificação.
