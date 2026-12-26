# Passo 09 — Submissão de respostas digitais

Versão cumulativa do Passo 08. Mantém o design e as dependências. Inclui uma migração SQL nova, a testar antes da publicação.

## Alterações

- `src/lib/survey-response.js`: validação centralizada dos nove tipos de pergunta, incluindo campos obrigatórios vazios ou só com espaços, opções inválidas, seleções repetidas, escala (incluindo zero e valores negativos), datas de calendário e horas. Campos opcionais vazios são omitidos e texto é aparado nas extremidades. Escalas são guardadas como strings, como na interface anterior. Identificadores desconhecidos são rejeitados em vez de apagar silenciosamente respostas antigas.
- Antes de cada gravação, consulta a identidade autenticada, o funcionário e os cargos atuais, o questionário e a resposta existente. Revalida o estado, destinatário, permissões e prazo. Uma nova submissão não substitui uma resposta existente; a edição exige o ID esperado e filtra pelo questionário e funcionário. Uma atualização sem linha devolvida não é considerada sucesso. Uma colisão de unicidade gera aviso específico. Estas verificações são executadas pelo cliente, não constituem autorização no servidor.
- `src/pages/SurveyRespond.jsx`: mensagens de validação por pergunta, relógio para atualizar disponibilidade enquanto a página está aberta, bloqueio síncrono de cliques repetidos, preservação da edição sem repor respostas a cada atualização da consulta, tratamento de erro/ausência do questionário e da resposta, correção da apresentação do zero e invalidação das caches relevantes após submissão. O formulário continua a permitir consultar respostas anteriores sem editar quando não está disponível. O prazo é reavaliado no momento da submissão, além da indicação na interface.
- `supabase/migrations/20261214210500_unique_digital_response.sql`: índice único sobre `(survey_id, employee_id)` para impedir inserções digitais duplicadas, inclusive concorrentes, quando ambos os identificadores estão preenchidos. Não altera nem elimina respostas. Se existirem duplicados históricos, a transação aborta. A aplicação da migração é necessária para proteção concorrente na base de dados.
- Mantém provisoriamente o contador legado com uma atualização condicional (não sobrescreve um contador entretanto alterado). Se o contador falhar após guardar a resposta, a interface confirma a resposta guardada e avisa que o indicador pode estar desatualizado. Não há reparação automática neste passo; a solução definitiva é reservada ao Passo 11. As respostas manuais e a duplicação digital/manual serão tratadas nos passos seguintes.

## Instalação e validação em desenvolvimento

1. Fazer cópia de segurança do projeto e da base de dados. Extrair o ZIP, repor o `.env` local e manter as configurações e migrações anteriores. Não substituir o `.env` de produção.
2. Confirmar no Supabase de desenvolvimento a existência da tabela e colunas da migração. Antes de aplicar, verificar se já há uma restrição única equivalente. Se existir, não é necessário criar outro índice; registar a decisão na gestão de migrações. Para verificar duplicados (resultado vazio esperado):

```sql
SELECT survey_id, employee_id, count(*) AS total
FROM public.survey_responses
WHERE survey_id IS NOT NULL AND employee_id IS NOT NULL
GROUP BY survey_id, employee_id
HAVING count(*) > 1;
```

3. Se houver duplicados, parar e decidir com o responsável pelos dados qual o tratamento adequado. Não eliminar respostas automaticamente. Caso contrário, aplicar a nova migração através do fluxo habitual de migrações Supabase, uma única vez. A criação do índice pode bloquear temporariamente escritas na tabela; escolher um período adequado. A transação tem limite de espera de bloqueios de 5 segundos.
4. Na pasta `dubral`, executar `npm ci`, `node --test tests/*.test.cjs` (Node 22), `npm run build` e `npm run dev`. Nenhuma dependência nova.
5. Testar com contas de desenvolvimento: enviar resposta válida; rejeitar espaços/campos obrigatórios em branco; escala zero; edição e histórico; dois separadores a submeter a mesma resposta; expiração durante o preenchimento; revogação de permissões e mudança de destinatário; falha de consulta/atualização; falha isolada do contador. Validar também a restrição única e as políticas RLS com os papéis apropriados.

## Limitações e decisões

- O ZIP não contém o esquema completo nem as políticas RLS atuais. As verificações frescas do cliente reduzem inconsistências, mas não garantem autorização, validação de respostas ou respeito pelo prazo contra pedidos diretos ao Supabase, relógio manipulado ou alterações concorrentes entre leitura e escrita. Essas regras devem ser impostas no servidor/base de dados com RLS e/ou RPC transacional e testadas antes de produção. O índice único protege duplicação digital, não substitui essas regras. A migração não foi executada nem testada contra PostgreSQL neste ambiente.
- Não alterei políticas RLS nem a lógica de funcionários ativos/inativos, questionários manuais, agendamento ou relatórios. Não resolvi conflitos entre duas edições simultâneas da mesma resposta (última gravação válida prevalece, como antes). O bloqueio de submissão é local ao formulário. Não há garantia de recuperação de uma edição se a rota for desmontada por perda de acesso ou mudança de sessão.
- Textos opcionais vazios são omitidos, e dados antigos inválidos podem exigir revisão antes de editar. A comparação de opções mantém os valores exatos. Uma resposta manual e uma digital ainda podem coexistir.
- 28 novos testes unitários/simulados; 208 entradas no executor Node, todas aprovadas. Três entradas agrupam 66 cenários de funções Edge, pelo que o total contabilizado como nos passos anteriores é 271 testes/cenários (208 - 3 + 66). Sintaxe/transpilação dos dois ficheiros JS/JSX verificada. Não foi feita compilação integral Vite, teste de navegador, teste PostgreSQL ou integração real com o Supabase. Nenhum dado real foi alterado.
