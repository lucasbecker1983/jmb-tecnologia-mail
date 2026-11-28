# Ponte IMAP do JMB Tecnologia Mail

O JMB Mail roda em Cloudflare Workers, que não aceitam conexões IMAP. Esta ponte é um
servidor IMAP comum (Node.js) que fica em uma máquina com a porta 993 aberta e traduz cada
comando IMAP em chamadas JMAP ao webmail. Ela **não guarda e-mails**: só o estado de UIDs e
flags locais (SQLite). Apagar `state.db` só faz os programas baixarem tudo de novo.

- Entrada: IMAP4rev1 (TLS implícito na 993, STARTTLS na 143).
- Login: e-mail + **senha de aplicativo** (Configurações → Senhas de aplicativo).
  A senha da conta não funciona (nem poderia: há segundo fator).
- Saída: JMAP em `JMAP_BASE`, com HTTP Basic.
- Envio: SMTP de submissão (`src/smtp.mjs`), também por JMAP (Email/import + EmailSubmission/set).

## O que o JMB Mail permite (e por isso o IMAP também)

| IMAP | No JMB Mail |
| --- | --- |
| Pastas | Entrada, Rascunhos, Enviados, Arquivo, Spam, Lixeira e as pastas do usuário (um nível). Caixas compartilhadas aparecem como `endereco@dominio/Pasta`. |
| Flags | `\Seen`, `\Flagged` vão para o servidor. `\Answered`, `\Deleted` e flags livres ficam só na ponte. |
| COPY | Como a mensagem só existe em uma pasta, COPY **move**. |
| EXPUNGE | Mensagem com `\Deleted` vai para a Lixeira; dentro da Lixeira é apagada de vez. |
| APPEND | Só em Rascunhos (limitação do `Email/import`). Mensagens enviadas já ficam em Enviados sozinhas. |
| Envio (SMTP) | Servidor de submissão nas portas 465 (TLS) e 587 (STARTTLS), mesma senha de aplicativo. Cada mensagem é importada como rascunho e enviada pelo JMB Mail (Resend, com reserva Maileroo) e fica em Enviados. Só aceita remetentes da conta; destinatários só do envelope viram Cco; limite de 10 MB, 50 destinatários e 100 mensagens por hora por conta. |
| Mensagens enviadas pelo app | O JMB Mail não guarda o MIME original: o conteúdo é remontado (sem anexos) ao baixar. |

## Instalação (resumo; precisa de root)

```bash
cd /opt/mailflare/imap-bridge && npm ci --omit=dev
useradd --system --home /var/lib/jmb-imap-bridge --shell /usr/sbin/nologin jmb-imap
install -m 640 -o root -g jmb-imap deploy/jmb-imap-bridge.env.example /etc/jmb-imap-bridge.env
certbot certonly --webroot -w /var/www/html -d imap.jmbtecnologia.com.br \
  --deploy-hook /opt/mailflare/imap-bridge/deploy/renew-hook.sh
cp deploy/jmb-imap-bridge.service /etc/systemd/system/ && systemctl daemon-reload
systemctl enable --now jmb-imap-bridge
```

O DNS `imap.jmbtecnologia.com.br` deve apontar (sem proxy da Cloudflare) para o servidor.

## Testes

```bash
npm ci && npm test
```

Os testes sobem um JMAP de mentira e usam o ImapFlow como cliente real.
