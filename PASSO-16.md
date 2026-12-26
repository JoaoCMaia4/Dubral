# Passo 16 — Limpeza de código e dependências

Base: `DUBRAL_Passo_15.zip`. Mantém as alterações funcionais dos passos 1–15. Não contém novas migrações SQL nem alterações às funções Supabase, regras de acesso, emails ou design.

## Limpeza

- Análise de imports/exports estáticos e imports dinâmicos literais a partir de `src/main.jsx`, incluindo os módulos partilhados do backend. Foram identificados 42 ficheiros JS/JSX/TS em `src` não alcançados pelo grafo: componentes UI de exemplo, `AuthLayout`, `GoogleIcon`, `ReminderChecker`, `ScrollToTop`, `use-mobile`, `app-params`, `surveyEmails`, `Register` e `utils/index.ts`. Todos foram removidos. Os 61 ficheiros de código restantes em `src` estão ligados ao grafo. Os componentes usados foram preservados, incluindo o drawer (Vaul), gráficos e exportação Excel dinâmica.
- Removidos os 15 ficheiros da antiga pasta `base44/`, sem referências no código ativo ou testes. A versão 15 continua a ser a cópia de referência para recuperar estes ficheiros, se necessário. Não foram efetuadas operações no serviço Base44 nem na base de dados.
- Removida a exportação `isIframe` não utilizada e a referência HTML a `/manifest.json`, inexistente no projeto. Não foi removida uma instalação PWA funcional (não existia manifesto no ZIP).
- Preservada a rota pública `/ativar-conta`, que apenas mostra um aviso para links antigos. Não se reintroduziu o registo público.
- Dependências diretas de execução: 65 → 25 (40 removidas, incluindo Stripe, Three, Leaflet, Quill, Moment, Framer Motion e bibliotecas dos componentes não utilizados). Mantido o plugin Tailwind usado na configuração. `@tanstack/query-core`, já presente transitivamente, foi declarado como dependência direta de desenvolvimento na mesma versão para suportar os testes. Não foram feitas atualizações de versões.
- `package-lock.json` regenerado pelo npm em modo offline (`npm install --package-lock-only --offline --ignore-scripts --no-audit --no-fund`). Entradas (incluindo raiz e opcionais): 672 → 500. As versões de todas as entradas mantidas foram comparadas com o passo 15 e não mudaram. Os pacotes necessários como dependências transitivas permanecem no lockfile.
- README atualizado em português com instruções para Vite/Supabase/Resend/Vercel. Adicionado `.env.example` sem credenciais, exceção correspondente no `.gitignore` e script `npm test`.

## Testes

- `npm test`: 331/331 aprovados, incluindo 327 anteriores e quatro novos testes (`tests/project-cleanup.test.cjs`). Verificam a resolução de imports locais, a inexistência de módulos frontend desligados, as dependências diretas do frontend, a coerência do lockfile e a preservação da rota antiga de aviso. Executados com Node 22.16.0 e dependências JavaScript do ZIP original, disponibilizadas localmente.
- ESLint: código de saída 0 com `node node_modules/eslint/bin/eslint.js . --quiet`, pois os executáveis de `node_modules/.bin` provenientes do ZIP Windows não têm permissão de execução no ambiente Linux. A configuração existente do ESLint não abrange todo o código nem equivale a uma auditoria integral.
- Build: tentativa com `node node_modules/vite/bin/vite.js build` interrompida pela falta do módulo nativo Linux `@rollup/rollup-linux-x64-gnu`. O lockfile contém as entradas opcionais Linux, mas as dependências instaladas disponíveis são as de Windows. Não foi possível confirmar uma instalação limpa com `npm ci`, nem a compilação integral com o novo conjunto de dependências. Os testes foram realizados com as dependências antigas instaladas; o teste de grafo e a comparação do lockfile complementam a verificação, mas não substituem a instalação limpa.

## Atualização

Extrair o ZIP para uma pasta nova. Conservar as variáveis públicas do frontend no `.env.local` e os segredos apenas no servidor. Usar `npm ci` com Node 22 para instalar a árvore reduzida, sem copiar `node_modules` da versão anterior. Executar `npm test`, `npm run lint` e `npm run build`. Validar no navegador os fluxos de login, recuperação, questionários, respostas digitais e manuais, exportação e gestão de funcionários. Não é necessária nova migração SQL; as anteriores continuam necessárias e por validar em teste. A revisão integral das políticas RLS, a compilação e os testes reais de integração continuam reservados para a validação final; não usar dados reais nem ativar emails automáticos durante os testes.
