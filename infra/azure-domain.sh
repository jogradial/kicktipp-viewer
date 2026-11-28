#!/usr/bin/env bash
# Bindet eine eigene (Sub-)Domain mit kostenlosem, verwaltetem TLS-Zertifikat an die Container App.
# Vorher beim Registrar: CNAME <domain> -> <App-FQDN> und TXT asuid.<domain> -> Verifizierungs-ID (gibt dieses Skript aus).
# Aufruf: DOMAIN=tipps.example.de infra/azure-domain.sh
set -euo pipefail
: "${DOMAIN:?DOMAIN setzen, z. B. tipps.example.de}"
RG=${RG:-rg-kicktipp}; ENV_NAME=${ENV_NAME:-cae-kicktipp}; APP=${APP:-kicktipp}
FQDN=$(az containerapp show -n "$APP" -g "$RG" --query properties.configuration.ingress.fqdn -o tsv)
VERIFY=$(az containerapp show -n "$APP" -g "$RG" --query properties.customDomainVerificationId -o tsv)
echo "DNS-Einträge beim Registrar:"
echo "  CNAME  $DOMAIN        -> $FQDN"
echo "  TXT    asuid.$DOMAIN  -> $VERIFY"
if [ "${1:-}" != "--bind" ]; then echo "Nach dem Eintragen erneut mit --bind aufrufen."; exit 0; fi
az containerapp hostname add -n "$APP" -g "$RG" --hostname "$DOMAIN" -o none
az containerapp hostname bind -n "$APP" -g "$RG" --hostname "$DOMAIN" --environment "$ENV_NAME" --validation-method CNAME -o none
echo "Fertig: https://$DOMAIN"
