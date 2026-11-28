#!/bin/sh
# Hook do certbot (--deploy-hook): copia o certificado renovado para a ponte e reinicia.
set -e
DOMAIN="${RENEWED_LINEAGE##*/}"
[ "$DOMAIN" = "imap.jmbtecnologia.com.br" ] || exit 0
install -d -m 750 -o root -g jmb-imap /etc/jmb-imap-bridge/tls
install -m 640 -o root -g jmb-imap "$RENEWED_LINEAGE/fullchain.pem" /etc/jmb-imap-bridge/tls/fullchain.pem
install -m 640 -o root -g jmb-imap "$RENEWED_LINEAGE/privkey.pem" /etc/jmb-imap-bridge/tls/privkey.pem
systemctl restart jmb-imap-bridge
