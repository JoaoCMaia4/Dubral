# DUBRAL — Plataforma interna

Aplicação web de gestão de funcionários, setores, cargos, questionários, respostas digitais e manuais, relatórios e notificações. Frontend em React/Vite, autenticação e dados no Supabase, emails através do Resend. O código antigo do Base44 deixou de fazer parte desta versão.

## Desenvolvimento local

Utilizar Node.js 22 (testado com 22.16.0) e npm. Extrair o projeto numa pasta nova; não substituir os segredos locais nem reutilizar uma pasta `node_modules` antiga.

1. Criar `.env.local` a partir de `.env.example` e preencher a URL e a chave pública (anon) de um projeto Supabase de **teste**. Nunca utilizar chaves administrativas no frontend.
2. Executar:

   ```sh
   npm ci
   npm run dev
   ```

3. Abrir o endereço local apresentado pelo Vite. As contas são criadas por convite; o registo público deve estar desativado.

## Verificações

```sh
npm test
npm run lint
npm run build
```

Os testes Node usam dados simulados e não enviam emails reais. A compilação gera `dist/`. Existe também o comando `npm run typecheck`, cuja validação integral fica para o passo 17.

## Backend e publicação

- O Supabase existente é necessário: este ZIP não contém uma exportação completa do esquema inicial nem das políticas RLS. Não é uma instalação de base de dados de raiz.
- Consultar `PASSO-01.md` a `PASSO-18.md` antes de atualizar o ambiente. Fazer uma cópia de segurança, rever e validar as migrações em teste, pela ordem dos ficheiros em `supabase/migrations/`.
- As Edge Functions estão em `supabase/functions/`. Configurar os segredos `SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `APP_URL` e `DUBRAL_CRON_SECRET` no servidor, nunca em variáveis `VITE_`. `SUPABASE_URL` é fornecido/configurado no ambiente das funções.
- Confirmar as políticas RLS, configurações de autenticação e URLs permitidos de recuperação. Só depois de validar a migração de emails e as funções, configurar o agendamento indicado no `PASSO-14.md`. Não ativar o Cron em produção durante testes.
- Para a Vercel, usar o comando de build `npm run build`, saída `dist` e as duas variáveis públicas indicadas no `.env.example`. Mantém-se o `vercel.json` para o encaminhamento de URLs.
- A rota `/ativar-conta` mantém o aviso para links antigos; a ativação efetiva é feita por convite/recuperação do Supabase.

## Organização

`src/`: interface e lógica; `public/`: recursos; `supabase/`: funções e migrações; `tests/`: testes locais; `PASSO-*.md`: histórico de alterações e limitações. O arquivo não inclui `node_modules`, `.git` nem credenciais.

## Versão final — Passo 18

Ler `GUIA_INSTALACAO.md` antes de instalar ou publicar. `PASSO-17.md` documenta os resultados reais dos testes, as alterações finais e os bloqueios. Esta versão é uma candidata a publicação: ainda precisa de instalação limpa/build, revisão das políticas RLS e validação das migrações num Supabase de teste. `APP_URL` é agora obrigatório nas funções de email.


A etapa 18 acrescenta a gestão de quota dos emails. Configurar `RESEND_USAGE_API_KEY` (Full access, mesmo workspace do envio) como segredo de servidor, aplicar a nova migração e atualizar `send-survey-notification`. Se a chave de envio já tiver acesso total, pode ser usada para a consulta. Confirmar o Cron a cada 5 minutos. Consultar `PASSO-18.md`.
