#!/usr/bin/env bash
# Richtet Azure Container Apps für den Kicktipp Viewer ein (idempotent) und verbindet GitHub Actions per OIDC.
# Benötigt: az (eingeloggt, Owner oder Contributor + RBAC-Admin auf der Ressourcengruppe, Recht für App-Registrierungen), gh (eingeloggt).
# Aufruf: KICKTIPP_SLUG=meine-runde GITHUB_REPO=user/kicktipp-viewer infra/azure-setup.sh
# Kostenbewusst: genau 1 Replica mit 0,25 vCPU / 0,5 GiB, keine Log Analytics, 1-GiB-Dateifreigabe für /data.
set -euo pipefail

: "${KICKTIPP_SLUG:?KICKTIPP_SLUG setzen}"
: "${GITHUB_REPO:?GITHUB_REPO setzen, z. B. user/kicktipp-viewer}"
RG=${RG:-rg-kicktipp}
LOC=${LOC:-westeurope}
ENV_NAME=${ENV_NAME:-cae-kicktipp}
APP=${APP:-kicktipp}
SHARE=kicktipp-data
IMAGE=${IMAGE:-ghcr.io/$(echo "$GITHUB_REPO" | tr '[:upper:]' '[:lower:]'):main}
BASIC_AUTH_USER=${BASIC_AUTH_USER:-}
PASSWORD_FILE=${PASSWORD_FILE:-$HOME/.kicktipp-viewer-site-password}
KICKTIPP_LOGIN_FILE=${KICKTIPP_LOGIN_FILE:-$HOME/.kicktipp-login}
KICKTIPP_LOGIN_HOST=${KICKTIPP_LOGIN_HOST:-}

az config set extension.use_dynamic_install=yes_without_prompt -o none 2>/dev/null
SUB=$(az account show --query id -o tsv)
TENANT=$(az account show --query tenantId -o tsv)

echo "Ressourcengruppe $RG ($LOC)"
az group create -n "$RG" -l "$LOC" --tags project=kicktipp-viewer -o none

SA=$(az storage account list -g "$RG" --query "[?tags.project=='kicktipp-viewer'].name | [0]" -o tsv)
if [ -z "$SA" ]; then
  SA=stkicktipp$(openssl rand -hex 4)
  echo "Speicherkonto $SA"
  az storage account create -n "$SA" -g "$RG" -l "$LOC" --sku Standard_LRS --kind StorageV2 \
    --min-tls-version TLS1_2 --allow-blob-public-access false --tags project=kicktipp-viewer -o none
fi
az storage share-rm create --storage-account "$SA" -g "$RG" --name "$SHARE" --quota 1 -o none 2>/dev/null || true

if ! az containerapp env show -n "$ENV_NAME" -g "$RG" -o none 2>/dev/null; then
  echo "Container-Apps-Umgebung $ENV_NAME (ohne Log Analytics)"
  az containerapp env create -n "$ENV_NAME" -g "$RG" -l "$LOC" --logs-destination none -o none
fi
KEY=$(az storage account keys list -n "$SA" -g "$RG" --query "[0].value" -o tsv)
az containerapp env storage set -n "$ENV_NAME" -g "$RG" --storage-name kicktippdata \
  --azure-file-account-name "$SA" --azure-file-account-key "$KEY" --azure-file-share-name "$SHARE" --access-mode ReadWrite -o none
unset KEY
ENV_ID=$(az containerapp env show -n "$ENV_NAME" -g "$RG" --query id -o tsv)

# Secrets und Umgebungsvariablen, die nur auf Wunsch gesetzt werden
SECRETS=""
EXTRA_ENV=""
yq() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/''/g")"; }   # YAML-String in einfachen Anführungszeichen
add_secret() {   # add_secret <secret-name> <ENV_NAME> <Wert>
  SECRETS="$SECRETS
      - name: $1
        value: $(yq "$3")"
  EXTRA_ENV="$EXTRA_ENV
          - name: $2
            secretRef: $1"
}
# Passwortschutz: BASIC_AUTH_USER setzen, dann wird ein Passwort erzeugt und als Secret hinterlegt.
if [ -n "$BASIC_AUTH_USER" ]; then
  if [ ! -s "$PASSWORD_FILE" ]; then
    (umask 077; openssl rand -base64 18 | tr -d '/+=' > "$PASSWORD_FILE")
  fi
  EXTRA_ENV="$EXTRA_ENV
          - name: BASIC_AUTH_USER
            value: $(yq "$BASIC_AUTH_USER")"
  add_secret basic-auth-password BASIC_AUTH_PASSWORD "$(cat "$PASSWORD_FILE")"
fi
# Kicktipp-Login für die Quoten: KICKTIPP_EMAIL/KICKTIPP_PASSWORD oder Datei (Zeile 1 E-Mail, Zeile 2 Passwort)
if [ -z "${KICKTIPP_EMAIL:-}" ] && [ -s "$KICKTIPP_LOGIN_FILE" ]; then
  KICKTIPP_EMAIL=$(sed -n 1p "$KICKTIPP_LOGIN_FILE"); KICKTIPP_PASSWORD=$(sed -n 2p "$KICKTIPP_LOGIN_FILE")
fi
if [ -n "${KICKTIPP_EMAIL:-}" ] && [ -n "${KICKTIPP_PASSWORD:-}" ]; then
  add_secret kicktipp-email KICKTIPP_EMAIL "$KICKTIPP_EMAIL"
  add_secret kicktipp-password KICKTIPP_PASSWORD "$KICKTIPP_PASSWORD"
  if [ -n "$KICKTIPP_LOGIN_HOST" ]; then
    EXTRA_ENV="$EXTRA_ENV
          - name: KICKTIPP_LOGIN_HOST
            value: $(yq "$KICKTIPP_LOGIN_HOST")"
  fi
fi
if [ -n "$SECRETS" ]; then SECRETS="    secrets:$SECRETS"; else SECRETS="    secrets: []"; fi
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
CURRENT_IMAGE=$(az containerapp show -n "$APP" -g "$RG" --query "properties.template.containers[0].image" -o tsv 2>/dev/null || true)
(umask 077; cat > "$TMP/app.yaml" <<YAML
location: $LOC
properties:
  managedEnvironmentId: $ENV_ID
  configuration:
    activeRevisionsMode: Single
    ingress:
      external: true
      targetPort: 8080
      transport: auto
      allowInsecure: false
$SECRETS
  template:
    containers:
      - name: kicktipp
        image: ${CURRENT_IMAGE:-$IMAGE}
        resources:
          cpu: 0.25
          memory: 0.5Gi
        env:
          - name: KICKTIPP_SLUG
            value: $KICKTIPP_SLUG
          - name: DATA_DIR
            value: /data$EXTRA_ENV
        volumeMounts:
          - volumeName: data
            mountPath: /data
        probes:
          - type: Liveness
            httpGet:
              path: /healthz
              port: 8080
            periodSeconds: 60
    scale:
      minReplicas: 1
      maxReplicas: 1
    volumes:
      - name: data
        storageType: AzureFile
        storageName: kicktippdata
        mountOptions: uid=1000,gid=1000,dir_mode=0700,file_mode=0600,nobrl
YAML
)
if [ -n "$CURRENT_IMAGE" ]; then
  echo "Container App $APP aktualisieren"
  az containerapp update -n "$APP" -g "$RG" --yaml "$TMP/app.yaml" -o none
else
  echo "Container App $APP anlegen ($IMAGE)"
  az containerapp create -n "$APP" -g "$RG" --yaml "$TMP/app.yaml" -o none
fi
APP_ID=$(az containerapp show -n "$APP" -g "$RG" --query id -o tsv)
FQDN=$(az containerapp show -n "$APP" -g "$RG" --query properties.configuration.ingress.fqdn -o tsv)

echo "GitHub-OIDC für $GITHUB_REPO"
CLIENT_ID=$(az ad app list --display-name "github-$APP-deploy" --query "[0].appId" -o tsv)
if [ -z "$CLIENT_ID" ]; then
  CLIENT_ID=$(az ad app create --display-name "github-$APP-deploy" --query appId -o tsv)
fi
az ad sp show --id "$CLIENT_ID" -o none 2>/dev/null || az ad sp create --id "$CLIENT_ID" -o none
# GitHub stellt OIDC-Subjects im klassischen Format oder mit Konto-/Repo-IDs aus (owner@id/repo@id); beide zulassen.
IDS=$(gh api "repos/$GITHUB_REPO" --jq '"\(.owner.login)@\(.owner.id)/\(.name)@\(.id)"')
for pair in "github-main repo:$GITHUB_REPO:ref:refs/heads/main" "github-main-ids repo:$IDS:ref:refs/heads/main"; do
  name=${pair%% *}; subject=${pair#* }
  if ! az ad app federated-credential list --id "$CLIENT_ID" --query "[?name=='$name']" -o tsv | grep -q .; then
    printf '{"name":"%s","issuer":"https://token.actions.githubusercontent.com","subject":"%s","audiences":["api://AzureADTokenExchange"]}' "$name" "$subject" > "$TMP/fic.json"
    az ad app federated-credential create --id "$CLIENT_ID" --parameters "$TMP/fic.json" -o none
  fi
done
# Nur diese eine Container App darf aus GitHub geändert werden.
az role assignment create --assignee "$CLIENT_ID" --role Contributor --scope "$APP_ID" -o none 2>/dev/null || true

gh variable set AZURE_CLIENT_ID -R "$GITHUB_REPO" -b "$CLIENT_ID"
gh variable set AZURE_TENANT_ID -R "$GITHUB_REPO" -b "$TENANT"
gh variable set AZURE_SUBSCRIPTION_ID -R "$GITHUB_REPO" -b "$SUB"
gh variable set AZURE_RESOURCE_GROUP -R "$GITHUB_REPO" -b "$RG"
gh variable set AZURE_CONTAINERAPP -R "$GITHUB_REPO" -b "$APP"

echo
echo "Fertig: https://$FQDN"
if [ -n "$BASIC_AUTH_USER" ]; then echo "Login: $BASIC_AUTH_USER, Passwort in $PASSWORD_FILE"; else echo "Ohne Passwortschutz (BASIC_AUTH_USER setzen, um ihn einzuschalten)"; fi
if [ -n "${KICKTIPP_EMAIL:-}" ]; then echo "Quoten: Kicktipp-Login als Secret hinterlegt"; else echo "Ohne Quoten (Kicktipp-Login in $KICKTIPP_LOGIN_FILE ablegen)"; fi
echo "Eigene Domain: CNAME <sub>.<domain> -> $FQDN, dann infra/azure-domain.sh"
