#!/bin/sh
# Imports the credentials and the workflow, activates it, then starts n8n.
set -e
cd "$(dirname "$0")"
export N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS=${N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS:-false}
node credentials.js /tmp/m4rkbot-credentials.json
n8n import:credentials --input=/tmp/m4rkbot-credentials.json
rm -f /tmp/m4rkbot-credentials.json
n8n import:workflow --input=workflow.json
n8n update:workflow --id=m4rkbotInbound01 --active=true
exec n8n start
