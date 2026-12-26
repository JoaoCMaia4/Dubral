# Passo 10 — Respostas manuais e associação a funcionários

Versão cumulativa do Passo 09. Mantém o design e as dependências. A migração SQL é obrigatória para utilizar esta versão.

## Alterações

- O formulário de respostas manuais identifica um funcionário registado pelo número exato, sem remover zeros iniciais. Nome e setor são preenchidos automaticamente; o cargo é opcional e limitado aos cargos do funcionário. Números vazios, inexistentes ou ambíguos não são aceites. A gravação volta a consultar sessão, permissões, funcionário, questionário e destinatários e reutiliza a validação de respostas digitais. Uma atualização tem de confirmar o identificador da resposta e o questionário. O formulário impede submissões repetidas e preserva as alterações enquanto aberto.
- Novas respostas manuais só são permitidas a gestores com permissão global de resultados, para destinatários atuais de questionários ativos, encerrados ou arquivados, depois da data de início (para permitir a transcrição de formulários em papel depois do prazo digital). A autorização do cliente deve ser complementada por políticas RLS no servidor. A edição de uma resposta já associada preserva o nome, setor e cargo históricos; não permite transferi-la para outro funcionário. Uma resposta antiga não associada pode ser revista manualmente.
- A migração acrescenta `linked_employee_id` à tabela `manual_survey_responses`, com o tipo real do ID de funcionário e uma chave estrangeira. Associa respostas históricas quando o número corresponde inequivocamente a um funcionário atual. Verifique a hipótese de que não foram reutilizados números de funcionário ao longo do tempo, antes de aplicar. Números desconhecidos ou ambíguos permanecem sem associação. Nenhuma resposta é apagada. Uma tabela interna, com RLS ativada e sem acesso direto dos utilizadores, mantém uma chave única comum `(survey_key,employee_key)` às respostas manuais e digitais. Triggers sincronizam o registo em inserções, alterações e eliminações, dentro da mesma transação. Um segundo índice impede repetir o mesmo número manual no mesmo questionário. Se já existirem conflitos históricos, toda a migração falha e reverte, sem eliminar dados. O registo é necessário para garantir unicidade entre tabelas, não apenas para pedidos enviados pela interface.
- Os resultados consultam as duas tabelas por páginas, restauram a apresentação de setor e cargo históricos e mostram a origem manual e os registos sem associação. A lista de destinatários que ainda não responderam considera também as respostas manuais associadas, sem duplicar IDs. As respostas não associadas continuam visíveis nos resultados, mas não são atribuídas a um destinatário sem validação. Retirados registos de respostas da consola. A eliminação filtra também o questionário e invalida caches relacionadas.
- Dashboard, lista de questionários e formulário digital utilizam a RPC `dubral_my_response_statuses` (autenticados, sem parâmetros). Esta consulta paginada devolve apenas IDs de questionários e indicação de resposta manual/digital da própria conta, sem expor as respostas manuais nem dados de terceiros. O questionário respondido em papel deixa de estar pendente e aparece com indicação de resposta registada. A interface de resposta digital bloqueia nova submissão nesse caso; a restrição SQL protege também pedidos simultâneos.

## Instalação (em desenvolvimento primeiro)

1. Fazer cópia de segurança. Extrair o ZIP, repor o `.env` local e manter as migrações e configurações anteriores. Confirmar esquema real, tipos, colunas e políticas RLS. Aplicar as migrações anteriores em ordem, se ainda não aplicadas.
2. Verificar os números de funcionários e eventuais respostas históricas duplicadas. Consultas de diagnóstico (não alteram dados):

```sql
SELECT btrim(employee_number::text) AS numero, count(*)
FROM public.employees
WHERE nullif(btrim(employee_number::text),'') IS NOT NULL
GROUP BY 1 HAVING count(*) > 1;

SELECT survey_id, btrim(employee_number::text) AS numero, count(*)
FROM public.manual_survey_responses
WHERE nullif(btrim(employee_number::text),'') IS NOT NULL
GROUP BY 1,2 HAVING count(*) > 1;

SELECT m.id AS manual_id, d.id AS digital_id, m.survey_id
FROM public.manual_survey_responses m
JOIN public.employees e ON btrim(e.employee_number::text)=btrim(m.employee_number::text)
JOIN public.survey_responses d ON d.employee_id=e.id AND d.survey_id=m.survey_id
WHERE nullif(btrim(m.employee_number::text),'') IS NOT NULL;
```

3. Se existirem duplicados ou números reutilizados, rever os registos com o responsável pelos dados antes de migrar. Não eliminar respostas automaticamente. Aplicar `supabase/migrations/20261214211000_link_manual_responses.sql` pelo processo habitual de migrações, uma única vez. A migração é transacional, bloqueia temporariamente escritas e tem limite de espera de bloqueios de 5 segundos. Verificar os registos não associados depois da migração:

```sql
SELECT id, survey_id, employee_number
FROM public.manual_survey_responses WHERE linked_employee_id IS NULL;
```

4. Publicar a interface apenas depois da migração: as consultas de estados dependem da nova RPC. Na pasta `dubral`, executar `npm ci`, `node --test tests/*.test.cjs` (Node 22), `npm run build`, `npm run dev`. Nenhuma dependência nova.
5. Testar com contas de desenvolvimento: número inexistente, número com zeros iniciais, funcionário com vários cargos, campos obrigatórios, funcionário fora do grupo de destinatários, resposta em papel depois do prazo, edição após mudança de setor/cargo, resposta manual anterior não associada, duplicação manual/digital nas duas ordens e em simultâneo, eliminação de resposta seguida de novo registo, consulta de pendentes e resultados. Confirmar que um funcionário não consegue consultar os estados ou respostas de outros. Validar o índice, triggers e RPC contra PostgreSQL real, incluindo a execução com as funções e RLS de produção. Reconciliar a lista de identidades com as respostas existentes se alguma operação privilegiada desativar triggers ou truncar tabelas.

## Limitações e decisões

- O esquema e as políticas RLS reais não estão incluídos no ZIP. As permissões, destinatários, prazos, conteúdos e identidade canónica da resposta são revalidados no cliente, mas a autorização e validação de pedidos diretos ao servidor exigem RLS/RPC adequadas. A migração protege unicidade de respostas associadas; não certifica segurança de toda a aplicação. O tipo da nova chave é obtido a partir da tabela real, mas as outras colunas e relações referidas devem existir. A migração e a concorrência SQL não foram executadas em PostgreSQL neste ambiente.
- O vínculo histórico parte do número único atual e não garante identificação de números reutilizados. Registos não associados são preservados e não contam como respostas de um funcionário até serem revistos. A restrição entre tabelas aplica-se a respostas com identidade associada; entradas antigas sem vínculo podem coexistir com respostas digitais até revisão. Não há reparação automática nem eliminação de duplicados. A edição de respostas associadas exige que o funcionário ainda tenha um número atual válido e inequívoco.
- Mantive a recolha em papel após o prazo digital, incluindo questionários arquivados, como decisão operacional para preservar a possibilidade de transcrição posterior. Não há data de resposta em papel independente da data de registo. O modelo mantém um cargo histórico opcional por resposta manual, sem guardar vários cargos nesse registo. Os nomes de setores/cargos são obtidos das tabelas atuais; se forem renomeados/apagados, o nome histórico pode mudar/desaparecer. Os próprios funcionários veem o estado da resposta manual, não o conteúdo; alterações são feitas pelo gestor.
- O contador `response_count` e os relatórios agregados ainda não foram corrigidos (passos 11 e 12); a exportação geral continua no passo 13. Não há proteção contra duas edições concorrentes da mesma resposta; a última válida prevalece. As listas paginadas não constituem uma fotografia transacional de escritas concorrentes.
- Testes: 27 novos testes unitários/simulados; 235 entradas aprovadas no executor Node, incluindo três entradas que agrupam 66 cenários Edge (298 testes/cenários no total, segundo a contagem anterior). Verificação de sintaxe dos seis ficheiros de aplicação alterados. Compilação Vite integral, teste de navegador, migração PostgreSQL e integração real com Supabase por validar. Não alterei dados de produção.
