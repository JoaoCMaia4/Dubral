# Passo 07 — Uniformização dos destinatários dos questionários

Versão cumulativa do Passo 06. Sem novas dependências ou migrações SQL. O desenho original foi mantido.

## Alterações

- `supabase/functions/_shared/survey-targeting.js`: fonte única de regras para todos os funcionários, setores, cargos e funcionários específicos. A relação `employee_positions` (campo `position_id` ou objeto `position.id`) é a fonte de verdade; o antigo `position_ids` não concede acesso. Identificadores numéricos e texto equivalente são comparados de forma consistente. Alvos inválidos, desconhecidos ou vazios não são interpretados como «todos». A seleção não duplica funcionários.
- `src/lib/survey-targeting.js`: reexportação para React. `route-access.js`, Dashboard, Surveys, SurveyResults e função de email passam a utilizar a regra partilhada. A disponibilidade temporal e o estado ativo também são partilhados. A consulta de histórico continua permitida quando já existe resposta própria, mesmo que o funcionário tenha mudado de setor/cargo.
- `SurveyBuilder.jsx`: valida o tipo de distribuição e exige pelo menos um ID selecionado para publicar um questionário restrito. Rascunhos podem ficar sem IDs selecionados. Campos que não correspondam ao tipo escolhido são limpos e os IDs duplicados removidos. Um registo antigo sem tipo de distribuição deve ser corrigido explicitamente pelo editor, nunca convertido automaticamente em «todos». A seleção de funcionários é paginada.
- `src/lib/survey-list.js`: Dashboard e Surveys partilham a consulta e a chave de cache, sem os anteriores limites de 50/200 questionários. A consulta é paginada (200 registos por pedido), ordenada por data e ID. A lista de origem dos modelos tem chave própria para evitar substituir a cache com apenas 100 questionários.
- `SurveyResults.jsx` e `send-survey-notification/index.ts`: consulta paginada dos funcionários com cargos, sem reutilizar a cache de listas sem essas relações. O servidor só envia a destinatários com email preenchido e mantém a deduplicação por endereço. O envio é abortado se uma página da consulta falhar.
- `Surveys.jsx`: o separador Pendentes só inclui questionários que o funcionário pode efetivamente responder; as permissões de gestão, resultados e histórico são preservadas. Removidos logs de respostas na lista.

## Instalação

1. Fazer cópia de segurança do projeto atual, incluindo `.env` local (não incluído no ZIP). Extrair o novo ZIP numa pasta de trabalho e repor o `.env` original. Manter as configurações e migrações necessárias dos passos anteriores.
2. Na pasta `dubral`, executar `npm ci` e `npm run build`. Para testes locais, `node --test tests/*.test.cjs` (Node 22, como utilizado nesta análise). `npm run dev` para validar a interface.
3. Antes de publicar no ambiente real, testar com um projeto Supabase de desenvolvimento e funcionários fictícios. Para atualizar a Edge Function a partir da pasta do projeto, com o projeto de testes já ligado e as variáveis de ambiente configuradas, executar `supabase functions deploy send-survey-notification`. A função importa automaticamente o módulo partilhado. Não alterar as definições de autenticação dos passos anteriores.
4. Publicar o frontend e a função atualizada em conjunto depois da validação. Nenhuma nova migração é necessária neste passo. Não repetir a migração do Passo 03 se já estiver instalada.

## Testes manuais recomendados

Criar funcionários de teste em dois setores, atribuir um e vários cargos, e utilizar contas com permissão `respond_surveys`. Publicar um questionário por cada modalidade (todos, setor, cargo, funcionários específicos) e confirmar Dashboard, Questionários, Pendentes, URL direto, lista de destinatários nos resultados e emails de teste. Verificar os casos de funcionário com dois cargos, sem cargos, alteração posterior de cargo, mudança de setor e questionário expirado. Confirmar que um questionário restrito sem seleção só pode ser guardado como rascunho. Confirmar que os modelos não entram nas listas de destinatários.

## Validações realizadas

- 33 novos testes unitários de destinatários e paginação.
- 169 testes anteriores (13 + 29 + 24 + 26 + 41 + 36) mantidos e aprovados; o teste de email duplicado usa dois IDs distintos para testar a deduplicação de endereços entre funcionários diferentes.
- 202 testes/cenários aprovados no total, com Node 22 e TypeScript disponível no ambiente de análise.
- Sintaxe verificada nos 10 ficheiros JS/JSX/TS de aplicação novos ou alterados.

## Limitações e decisões

- A pertença ao público-alvo é diferente da autorização para responder: continua a exigir `respond_surveys`. Não alterámos o conceito de público-alvo definido no projeto. Os resultados incluem destinatários mesmo sem email; os emails só são enviados a quem tem endereço preenchido. A definição de funcionário ativo/inativo não foi alterada porque o esquema real e as regras de desativação não estão disponíveis.
- O público é calculado a partir dos setores/cargos atuais, como no projeto original. Não é uma fotografia dos destinatários à data de publicação. Uma mudança posterior de cargo ou setor pode alterar os destinatários atuais. Não foram adicionadas tabelas de histórico.
- A paginação assume o limite por pedido do Supabase igual ou superior a 200 e não é uma fotografia transacional de dados sujeitos a alterações concorrentes. Confirmar configuração real e políticas RLS; as consultas do browser têm de poder obter as relações de cargos autorizadas. Não foi modificado nenhum dado real e não foram enviados emails.
- A validação de publicação no frontend exige IDs válidos e seleção não vazia, não garante que os IDs continuam a existir nem que o grupo tem funcionários. Não substitui validações SQL/RLS. Não há migração adicional.
- Respostas manuais, deduplicação entre respostas digitais e manuais, contadores, taxas de participação, tratamento global de falhas de consulta e otimização das restantes consultas são passos posteriores. Não foram corrigidos nesta fase.
- A compilação completa do Vite e os testes de integração com Supabase e Resend reais não foram executados. O ZIP não contém `node_modules`, `.env` ou histórico Git, tal como a versão anterior.
