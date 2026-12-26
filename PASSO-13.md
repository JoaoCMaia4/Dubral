# Passo 13 — Exportação de resultados (Excel/CSV)

## Alterações
- `src/lib/survey-export.js`: dados e estatísticas partilhados entre formatos, nomes de ficheiro seguros, proteção de células CSV, formatação de datas, controlo de permissões e geração XLSX.
- `src/pages/SurveyResults.jsx`: mostra a exportação apenas quando o funcionário tem acesso aos resultados e a permissão `export_data`. Remove a função CSV antiga que não estava ligada à interface. Utiliza a mesma data/hora da última atualização no ecrã e no ficheiro.
- `src/components/surveys/ExportColumnsModal.jsx`: escolha real entre XLSX e CSV; seleção de colunas (incluindo origem digital/manual); seleção/limpeza total; bloqueio de pedidos repetidos; mensagens de erro. XLSX é carregado apenas quando necessário.
- `tests/survey-export.test.cjs`: 20 novos testes Node.

## Decisões e comportamento
- Administradores mantêm acesso total. Os restantes utilizadores precisam de `export_data` e de permissão de consulta dos resultados daquele questionário (próprio ou global, de acordo com o passo 4). Verifica-se novamente a conta, as permissões e o questionário no Supabase imediatamente antes de descarregar. Confirme se a permissão `export_data` existe e está atribuída aos cargos autorizados no projeto real; não foram atribuídas permissões automaticamente.
- XLSX (formato predefinido): duas folhas, Respostas e Estatísticas, com larguras de coluna e filtro na folha Respostas. Identificadores e respostas individuais são texto; contagens e percentagens em pontos percentuais são valores numéricos. Apenas perguntas selecionadas aparecem nas estatísticas por pergunta; os indicadores globais do questionário são sempre incluídos. Os cálculos reutilizam `report-statistics.js`, incluindo respostas manuais, escalas zero, opções repetidas e participação sobre destinatários atuais.
- CSV: apenas a tabela Respostas, com colunas escolhidas, separador `;`, BOM UTF-8, aspas e quebras CRLF. Texto potencialmente interpretável como fórmula recebe um apóstrofo de proteção, incluindo valores negativos representados como texto. Não remover essa proteção antes de importar para aplicações de folhas de cálculo. Excel pode converter automaticamente números de funcionário em CSV e perder zeros iniciais; usar XLSX ou importar a coluna explicitamente como texto. CSV não suporta duas folhas.
- Exportação usa os dados já apresentados na página (não uma nova consulta dos resultados). A data/hora utiliza o fuso do navegador, preferindo `updated_at` quando disponível. As regras para dados manuais e históricos permanecem iguais às dos passos 10–12.

## Instalação
1. Guarde o projeto anterior e o `.env` local. Extraia o ZIP novo, mantenha o `.env` do seu ambiente e instale as dependências com `npm ci` caso não estejam instaladas.
2. Não é necessária nova migração SQL nem publicação de novas Edge Functions neste passo. As migrações e configurações dos passos anteriores continuam necessárias.
3. Execute `node --test tests/*.test.cjs` e `npm run build`. Depois execute `npm run dev` e teste num ambiente de teste com o Supabase configurado.
4. Teste com administrador, gestor global com/sem `export_data` e gestor de questionários próprios com/sem `export_data`. Confirme que não consegue exportar questionários alheios com permissões apenas de resultados próprios.
5. Selecione algumas colunas, exporte nos dois formatos e confirme nomes, valores, respostas manuais e percentagens. Teste caracteres portugueses, aspas, vírgulas, pontos e vírgulas, números com zeros iniciais e respostas que comecem por `=`. Confirme que perguntas não selecionadas não aparecem nas estatísticas por pergunta.

## Validações efetuadas neste ambiente
- 286/286 testes Node aprovados (266 anteriores + 20 novos).
- Análise sintática Babel dos três ficheiros de aplicação alterados/adicionados.
- Geração e leitura efetiva de XLSX em memória com a biblioteca `xlsx` do arquivo original: duas folhas, número `001` preservado, valor `=1+1` guardado como texto sem fórmula, contagem numérica.
- Integridade do arquivo ZIP e preservação dos ficheiros anteriores.

## Limitações
Não foram feitas alterações à base de dados real, não foram testadas contas reais e não foi realizada a compilação integral nem a validação visual no navegador. A proteção da exportação é da aplicação: utilizadores com acesso de leitura aos dados podem tecnicamente copiá-los ou consultá-los diretamente. O controlo real da leitura depende das políticas RLS; não afirmar que uma permissão de exportação no frontend impede toda a extração de dados. A biblioteca XLSX existente não foi atualizada; a revisão de dependências pertence à fase posterior de otimização/limpeza. Não usar os testes simulados como certificação de segurança.
