#!/usr/bin/env bash
#
# Interactive setup for WeatherMap's backend connections. Run this ON the
# server, from inside the deployed App View folder (where this script and
# appConfig.properties live), after unzipping WeatherMap.zip:
#
#   cd <PC_HOME>/PC/webapps/pc/apps/user/WeatherMap
#   bash setup.sh
#
# Invoke it with `bash`, not `./setup.sh` — when the App View is deployed
# through the Portal's App Deployment page, the upload strips the
# executable bit and `./setup.sh` fails with "Permission denied".
#
# Run it as the OS user that runs Performance Center — the owner of this
# folder. That user needs write access here, and the .properties files
# this script writes have to stay readable by the Portal's JVM.
#
# Prompts for Spectrum (optional), AppNeta (optional), the Data
# Aggregator (asked whenever AppNeta is configured — it's always
# deployed alongside NetOps Portal, so there's no reason to skip it),
# NCM configuration compliance (optional), an OpenWeatherMap API key
# (optional), and the Triage View page id, then writes the real .properties files
# and updates runtime-config.json. No Node/npm needed —
# this is plain bash, since most customer environments won't have a
# JS build toolchain installed.
#
# Safe to re-run: skips any file that already exists unless you confirm
# you want to reconfigure it.

set -euo pipefail

if [[ ! -f "appConfig.properties" ]]; then
  echo "Error: appConfig.properties not found in $(pwd)." >&2
  echo "Run this script from inside the deployed WeatherMap folder." >&2
  exit 1
fi

# --- helpers -----------------------------------------------------------

# Escape a value for safe use as a sed replacement (delimiter is |).
sed_escape() {
  printf '%s' "$1" | sed -e 's/[\&|]/\\&/g'
}

ask() {
  local prompt="$1" default="${2:-}"
  local reply
  if [[ -n "$default" ]]; then
    read -r -p "$prompt [$default]: " reply
    echo "${reply:-$default}"
  else
    read -r -p "$prompt: " reply
    echo "$reply"
  fi
}

ask_secret() {
  local prompt="$1"
  local reply
  read -r -s -p "$prompt: " reply
  echo "" >&2
  echo "$reply"
}

ask_yn() {
  local prompt="$1" default="${2:-N}"
  local reply
  read -r -p "$prompt [$default]: " reply
  reply="${reply:-$default}"
  [[ "$reply" =~ ^[Yy] ]]
}

# write_properties <example-file> <real-file> <key=value> [<key=value> ...]
write_properties() {
  local example="$1" real="$2"
  shift 2
  if [[ -f "$real" ]]; then
    if ! ask_yn "$real already exists — reconfigure and overwrite it?" "N"; then
      echo "  Skipping $real."
      return 0
    fi
  fi
  cp "$example" "$real"
  # This file holds a password or API token, so narrow it before any
  # secret is written into it — that also covers the sed -i.bak copies
  # below, which would otherwise inherit the template's world-readable
  # mode and strand credentials if the script is interrupted.
  chmod 600 "$real"
  # Performance Center often runs as a dedicated service account rather
  # than root. If setup.sh was run with sudo, a root-owned 0600 file
  # would be unreadable by the proxy JSPs, so hand it to whoever owns the
  # deployed folder. No-op when they are already the same user.
  chown --reference=. "$real" 2>/dev/null || true
  local pair key value
  for pair in "$@"; do
    key="${pair%%=*}"
    value="${pair#*=}"
    sed -i.bak "s|^${key}=.*|${key}=$(sed_escape "$value")|" "$real"
  done
  rm -f "${real}.bak"
  echo "  Wrote $real."
}

echo "=== WeatherMap backend setup ==="
echo ""

# --- Spectrum (optional) ------------------------------------------------

if ask_yn "Configure Spectrum (device/alarm severity coloring)?" "Y"; then
  echo "--- Spectrum ---"
  spectrum_url=$(ask "Spectrum REST base URL (e.g. http://spectrum.example.com:8080/spectrum/)")
  spectrum_user=$(ask "Spectrum username")
  spectrum_password=$(ask_secret "Spectrum password")
  spectrum_verify="false"
  if ask_yn "Verify Spectrum's TLS certificate? (say no for self-signed dev certs)" "N"; then
    spectrum_verify="true"
  fi
  write_properties spectrum-proxy.properties.example spectrum-proxy.properties \
    "spectrum.base.url=$spectrum_url" \
    "spectrum.user=$spectrum_user" \
    "spectrum.password=$spectrum_password" \
    "spectrum.ssl.verify=$spectrum_verify"
  echo ""
fi

# --- AppNeta (optional) --------------------------------------------------

configured_appneta=false
if ask_yn "Configure AppNeta Monitoring Points?" "N"; then
  echo "--- AppNeta ---"
  appneta_url=$(ask "AppNeta REST base URL (e.g. https://your-tenant.pm.appneta.com/api/)")
  appneta_org=$(ask "AppNeta organization id (numeric orgId)")
  appneta_token=$(ask_secret "AppNeta API token")
  appneta_verify="true"
  if ask_yn "Verify AppNeta's TLS certificate? (say no only for on-prem AppNeta with a self-signed cert)" "Y"; then
    appneta_verify="true"
  else
    appneta_verify="false"
  fi
  write_properties appneta-proxy.properties.example appneta-proxy.properties \
    "appneta.base.url=$appneta_url" \
    "appneta.org.id=$appneta_org" \
    "appneta.token=$appneta_token" \
    "appneta.ssl.verify=$appneta_verify"
  configured_appneta=true
  echo ""
fi

# --- Data Aggregator (required if AppNeta is configured) ----------------

if [[ "$configured_appneta" == true ]]; then
  echo "--- Data Aggregator (for AppNeta path -> PC deep-links) ---"
  da_url=$(ask "DA REST URL (e.g. https://your-da-host/rest/sdn/networkpath/filtered/)")
  da_user=$(ask "NetOps Portal username (DA uses the same login)")
  da_password=$(ask_secret "NetOps Portal password")
  da_verify="false"
  if ask_yn "Verify the DA's TLS certificate? (say no for self-signed dev certs)" "N"; then
    da_verify="true"
  fi
  write_properties da-proxy.properties.example da-proxy.properties \
    "da.target.url=$da_url" \
    "da.user=$da_user" \
    "da.password=$da_password" \
    "da.ssl.verify=$da_verify"
  echo ""
fi

# --- NCM configuration compliance (optional) ----------------------------

if ask_yn "Configure NCM (device configuration compliance)?" "N"; then
  echo "--- NCM ---"
  ncm_url=$(ask "NCM web app URL as reached from this server (e.g. https://ncm-host:8880/ncm-webapp/)")
  ncm_user=$(ask "NCM username")
  ncm_password=$(ask_secret "NCM password")
  ncm_verify="false"
  if ask_yn "Verify NCM's TLS certificate? (say no for self-signed dev certs)" "N"; then
    ncm_verify="true"
  fi
  write_properties ncm-proxy.properties.example ncm-proxy.properties \
    "ncm.base.url=$ncm_url" \
    "ncm.user=$ncm_user" \
    "ncm.password=$ncm_password" \
    "ncm.ssl.verify=$ncm_verify"
  echo "The device popup can link to each device in the NCM web UI. That URL is"
  echo "the one browsers use, which is often not the one above."
  ncm_ui=$(ask "NCM web UI URL for browsers (e.g. https://ncm.example.com; blank = no link)")
  ncm_ui_json=null
  if [[ "$ncm_ui" =~ ^https?://[^/\"\\]+[^\"\\]*$ ]]; then
    ncm_ui_json="\"$(sed_escape "$ncm_ui")\""
  elif [[ -n "$ncm_ui" ]]; then
    echo "  Not an http(s) URL — leaving the NCM link off."
  fi
  sed -i.bak "s|\"uiBaseUrl\":[^,}]*|\"uiBaseUrl\": ${ncm_ui_json}|" runtime-config.json
  rm -f runtime-config.json.bak
  echo "  Set the NCM link URL in runtime-config.json."
  echo ""
fi

# --- runtime-config.json: OpenWeatherMap API key (optional) -------------

# WeatherMap doesn't ship an OpenWeatherMap key. Without one, the
# Precipitation / Temperature / Wind / Clouds layers are left out of the
# Env menu and the popup's Weather tab shows a "not set up" message; Weather
# Radar (RainViewer) needs no key and still works.
# The key isn't a password — users' browsers send it straight to
# OpenWeatherMap — so it's read visibly, which lets you check the paste.
echo "--- OpenWeatherMap (Precipitation, Temperature, Wind, Clouds layers and the Weather tab) ---"
echo "Free key: sign up at https://home.openweathermap.org/users/sign_up, then copy it"
echo "from https://home.openweathermap.org/api_keys. Weather Radar works without one."
current_owm=$(grep -o -E '"owmApiKey"[[:space:]]*:[[:space:]]*"[^"]*"' runtime-config.json 2>/dev/null \
  | head -1 | sed -E 's/.*"([^"]*)"$/\1/' || true)
if [[ -n "$current_owm" ]]; then
  echo "A key is already set (ending ...${current_owm: -4})."
  owm_key=$(ask "Paste a new OpenWeatherMap API key (blank = keep the current one)")
else
  owm_key=$(ask "Paste your OpenWeatherMap API key (blank = skip; those layers stay off)")
fi
owm_key="${owm_key//[[:space:]]/}"
if [[ -z "$owm_key" ]]; then
  if [[ -n "$current_owm" ]]; then
    echo "  Kept the current key."
  else
    echo "  No key — the OpenWeatherMap layers stay off and the Weather tab says it isn't set up. Re-run to add one."
  fi
elif [[ ! "$owm_key" =~ ^[A-Za-z0-9]{16,64}$ ]]; then
  echo "  That doesn't look like an OpenWeatherMap key (letters and digits only,"
  echo "  usually 32 characters). Nothing changed — re-run setup.sh to try again."
else
  if grep -q '"owmApiKey"' runtime-config.json; then
    sed -i.bak "s|\"owmApiKey\":[^,}]*|\"owmApiKey\": \"${owm_key}\"|" runtime-config.json
  else
    # A runtime-config.json from before the key was a setting: add it first.
    sed -i.bak "0,/{/s//{\n  \"owmApiKey\": \"${owm_key}\",/" runtime-config.json
  fi
  rm -f runtime-config.json.bak
  echo "  Saved the key in runtime-config.json."
  # Best-effort check. Users' browsers call OpenWeatherMap, not this server,
  # so a server without internet access can't test it — that's not an error.
  if command -v curl >/dev/null 2>&1; then
    owm_code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' \
      "https://api.openweathermap.org/data/2.5/weather?lat=0&lon=0&appid=${owm_key}" || true)
    case "$owm_code" in
      200) echo "  OpenWeatherMap accepted the key." ;;
      401) echo "  OpenWeatherMap doesn't accept this key yet. A brand-new key can take up to"
           echo "  a couple of hours to activate; if it still fails after that, check it at"
           echo "  https://home.openweathermap.org/api_keys." ;;
      *)   echo "  Couldn't check the key from this server (no reply from OpenWeatherMap)."
           echo "  That's fine if this server has no internet access — browsers make the calls." ;;
    esac
  fi
fi
echo ""

# --- runtime-config.json: Triage View page id (required) ----------------

echo "--- Triage View deep-link (required for the 'Investigate in Triage View' links) ---"
echo "Find this by opening Triage View in your Portal and checking the page id in the URL."
triage_id=$(ask "Triage View page id (leave blank to hide the deep-links)")
if [[ -n "$triage_id" ]]; then
  cp runtime-config.json runtime-config.json.bak
  sed -i.bak2 "s|\"triageViewPageId\":[^,}]*|\"triageViewPageId\": ${triage_id}|" runtime-config.json
  rm -f runtime-config.json.bak runtime-config.json.bak2
  echo "  Updated runtime-config.json."
else
  cp runtime-config.json runtime-config.json.bak
  sed -i.bak2 "s|\"triageViewPageId\":[^,}]*|\"triageViewPageId\": null|" runtime-config.json
  rm -f runtime-config.json.bak runtime-config.json.bak2
  echo "  Set triageViewPageId to null (deep-links hidden)."
fi
echo ""

echo "=== Done ==="
echo "If this was a first-time setup on a fresh deployment, you're ready —"
echo "load the App View in your dashboard."
echo ""
echo "If you were CORRECTING a value the app had already used, restart"
echo "Performance Center — each proxy JSP caches its .properties in memory"
echo "on first request, so edits are otherwise ignored:"
echo "    sudo systemctl restart caperfcenter_console"
echo ""
echo "runtime-config.json needs no restart — the browser refetches it on"
echo "every page load."
