# Leitor da caixa de registro (CCO) -> histórico da oportunidade

## 1. Caixa no HostGator (cPanel)
1. cPanel > Contas de e-mail > criar `registro@seudominio.com.br` (nome à sua escolha).
2. Anote servidor IMAP (normalmente `mail.seudominio.com.br`, porta 993/SSL).
3. **Teste do "+":** envie um e-mail para `registro+teste@seudominio.com.br`. Se chegar na caixa, o endereço com
   código (`registro+msc-26107@...`) funciona. Se NÃO chegar, ainda funciona usando o código no ASSUNTO
   (`[MSC-26107]`) — o botão "Enviar e-mail" do CRM coloca os dois.

## 2. Backend (Supabase)
- Rotas no index.tsx (veja `backend/index-inbox-routes.txt`).
- Secrets da Edge Function:
  `supabase secrets set CRM_INBOUND_SECRET=<segredo-longo> CRM_INBOUND_ALLOWED_DOMAINS=seudominio.com.br`
  (sem CRM_INBOUND_ALLOWED_DOMAINS nada é vinculado sozinho; tudo vai para a triagem).

## 3. Onde rodar o leitor (precisa estar sempre ligado, ou agendado)
- **GitHub Actions (grátis, a cada 5 min):** use `github-actions-example.yml` (guardar as variáveis em Secrets).
- **Qualquer servidor/VPS:** `npm install && node --env-file=.env poller.mjs` (use pm2/systemd), ou cron com `--once`.
- A senha IMAP fica só nesse ambiente, nunca no front-end.

Falhas ficam como "não lido" e são tentadas de novo; o CRM ignora duplicados (Message-ID).
