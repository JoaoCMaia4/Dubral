# Passo 17 — Revisão final e preparação da versão cumulativa

## Resultado

A versão DUBRAL_Final.zip deriva diretamente de DUBRAL_Passo_16.zip e inclui o trabalho dos 17 passos. É uma **candidata a publicação**, não uma versão certificada em produção. O design e os módulos ativos foram preservados; não foi alterada a infraestrutura nem enviado qualquer email real. Não foram removidos ficheiros ou alteradas dependências neste passo. As cinco migrações anteriores permanecem iguais.

## Correções finais

- `src/lib/employee-write.js` e `src/pages/Employees.jsx`: separar confirmação do registo, associação dos cargos e aceitação do convite. Não apresentar sucesso de envio quando a função falha ou quando não confirma explicitamente `success` e `email_sent`. Se a associação dos cargos falhar, preservar o funcionário e não solicitar o convite; avisar o gestor para rever o registo em vez de criar outro. Remover o log com a resposta do convite e a instrução de apagar contas Auth para resolver conflitos. Na edição, verificar que o registo foi atualizado antes de alterar os cargos e indicar eventual falha parcial.
- Na interface, gestores comuns não podem editar administradores nem alterar o papel de administrador. Administradores não podem alterar o próprio papel através do formulário de funcionários. Trata-se de uma decisão conservadora para reduzir o risco de promoção ou perda acidental do acesso administrativo. **Ainda é obrigatório validar as políticas RLS**: o código React não impede pedidos diretos. A atribuição de cargos e delegação de permissões não foram convertidas numa política de servidor sem conhecer o esquema e regras da empresa.
- Nas funções `invite-employee` e `send-survey-notification`: exigir `APP_URL` HTTPS explicitamente configurado. Não usar o domínio de produção como alternativa num projeto de teste. Os casos com URL ausente/inseguro foram adicionados às suites de testes dos endpoints.
- Ajustar a configuração local de Auth ao porto Vite 5173 e às URLs de recuperação. Não alterar configuração remota. `jsconfig.json` passa a declarar `noEmit: true` para assegurar que o diagnóstico de tipos não escreve código.
- Adicionar `GUIA_INSTALACAO.md` e `supabase/scripts/release_preflight_readonly.sql` (inspeção de metadados; não altera a base). A checklist de aceitação e os passos de publicação e reversão constam do guia.

## Validações efetivamente executadas

| Verificação | Resultado |
|---|---|
| `npm test` (Node 22.16.0) | 337 testes aprovados, zero falhas, incluindo 6 novos testes Node e cenários adicionais nas suites de endpoints já existentes |
| ESLint (`node node_modules/eslint/bin/eslint.js . --quiet`) | código de saída 0; sem erros no âmbito do lint configurado |
| Grafo de imports e dependências | testes de integridade do passo 16 aprovados |
| Versões dos pacotes diretos | coincidem com o lockfile (43 pacotes diretos de execução/desenvolvimento na instalação disponível) |
| `config.toml` | TOML interpretado com sucesso |
| `npm ci` em Linux | não concluído; falhas de resolução DNS `EAI_AGAIN` para registry.npmjs.org. Utilizados os módulos JS existentes no ZIP original para as verificações possíveis |
| `vite build` | não concluído: não está disponível `@rollup/rollup-linux-x64-gnu` na instalação original para Windows. O lockfile contém a entrada Linux; é necessário instalar os pacotes corretamente |
| `npm run typecheck` / tsc | saída 2, 620 diagnósticos; principalmente inferência de props, contexto React e tipos de mutações. Não foram ocultados/desativados; não se presume que todos sejam inofensivos. São uma dívida técnica a rever |
| Auditoria de vulnerabilidades de dependências | não executada com dados atuais; requer acesso ao registry |
| SQL, RLS, integração Supabase e Deno real | não executados; não há acesso à base de dados real nem a PostgreSQL/Deno neste ambiente |
| Navegador com contas reais, desempenho e emails | não testados |

As suites de testes usam simulações. A passagem dos testes não garante o correto funcionamento em produção. O número efetivo de testes Node passou de 331 para 337; os testes adicionais de URL são cenários agrupados nas suites existentes. Os binários e a instalação de dependências não fazem parte do ZIP final. O lint verifica o âmbito configurado em `eslint.config.js`; não equivale a uma auditoria de todas as linhas.

## Riscos residuais e decisão de publicação

A base de dados inicial e as políticas RLS não foram fornecidas. A proteção de rotas e as verificações da interface não substituem a validação de permissões/identidade/prazos no servidor. A gestão de funcionários e cargos continua a executar operações separadas; em falhas parciais é necessário reconciliar dados. O sistema de reenvio de convite não foi implementado. As migrações podem interromper-se se detetarem duplicados, dados órfãos ou triggers antigos; não remover dados para forçar a execução. Os cálculos de participação usam os destinatários atuais, não uma lista histórica fixa. Os emails requerem configuração, ativação explícita do Cron e validação em teste. As restantes decisões estão nos documentos PASSO-01 a PASSO-16.

Antes de entrar em produção, cumprir a checklist de `GUIA_INSTALACAO.md`, incluindo instalação limpa, build, revisão de dependências, políticas RLS, validação de migrações, testes com diferentes perfis e aprovação do administrador. Não publicar apenas porque os testes simulados passaram. Não existe `dist` pré-compilado.
