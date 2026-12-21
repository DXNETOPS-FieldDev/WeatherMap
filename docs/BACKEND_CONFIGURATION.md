# WeatherMap — Backend Configuration

This doc covers connecting WeatherMap to your Spectrum, AppNeta,
Data Aggregator REST WebServices, and NCM backends, and the one-time
Content-Security-Policy change your NetOps Portal needs for the
weather/radar/power-outage overlays. (Device inventory and metrics
come from the Data Aggregator automatically, via Performance Center's
own OData API — nothing to configure there; that's a separate,
always-on path from the Data Aggregator REST WebServices covered
below.) See the main [README](../README.md) for download, install,
top-level configuration, and running the app.

## Recommended: run `setup.sh` instead of editing files by hand

The deployed App View folder includes `setup.sh` — an interactive
script (plain bash, no Node/npm needed) that prompts for each backend's
connection details and writes the `.properties` files for you:

```bash
cd <PC_HOME>/PC/webapps/pc/apps/user/WeatherMap
bash setup.sh
```

Run it as the OS user that runs Performance Center — the owner of the
deployed folder. Use `bash setup.sh` rather than `./setup.sh`: deploying
through the Portal's **App Deployment** page strips the executable bit,
so `./setup.sh` fails with `Permission denied`.

The `.properties` files it writes hold passwords and API tokens, so the
script sets them to mode `600` and gives them the deployed folder's
owner.

It covers everything below (Spectrum, AppNeta, the Data Aggregator, NCM,
and the Triage View page id) in one guided pass, and is safe to re-run —
it asks before overwriting a file that's already configured. The
sections below describe what the script does under the hood, and are
still the reference if you'd rather edit a file directly (e.g. to
change one value later without re-running the whole flow).

---

## `spectrum-proxy.properties` — Spectrum backend *(optional)*

Only needed if you have a Spectrum instance and want device/alarm
severity coloring. Without it, WeatherMap still renders devices from
Performance Center — they just show as normal/green. The Spectrum
proxy needs to know where your Spectrum server is and how to
authenticate. **Copy the shipped template and fill it in:**

```bash
cp spectrum-proxy.properties.example spectrum-proxy.properties
# then edit spectrum-proxy.properties — fill in your values
```

| Key | What to set |
|---|---|
| `spectrum.base.url` | Your Spectrum REST URL, e.g. `http://spectrum.example.com:8080/spectrum/` (trailing slash required). Use whatever scheme and port your Spectrum is actually configured for. |
| `spectrum.user` / `spectrum.password` | Spectrum credentials. Browser never sees them. Auto-obfuscated on disk after the first request (see template comments). |
| `spectrum.ssl.verify` | `true` for production with valid certs, `false` for self-signed dev certs |

The default above needs **no reverse proxy at all** — most customers
should just use it as-is. If Performance Center can't reach Spectrum
directly, see [Reverse proxy configuration](#reverse-proxy-configuration).

---

## `appneta-proxy.properties` — AppNeta backend *(optional)*

Only needed if you want the AppNeta Monitoring Points feature, or the
ISP outage check to find ISPs from AppNeta traceroutes
([`fromAppNeta`](#finding-the-isps-automatically)). Same pattern as the
Spectrum proxy:

```bash
cp appneta-proxy.properties.example appneta-proxy.properties
# then edit appneta-proxy.properties — fill in your values
```

| Key | What to set |
|---|---|
| `appneta.base.url` | Your AppNeta tenant REST URL, e.g. `https://demo.pm.appneta.com/api/` (trailing slash required) |
| `appneta.org.id` | Numeric AppNeta org id. Injected server-side so the App View can't query other orgs. Get this from your AppNeta tenant admin. |
| `appneta.token` | AppNeta API token. Generate in AppNeta UI under user profile → API Access Tokens. Browser never sees it. Auto-obfuscated on disk after first request. |
| `appneta.ssl.verify` | `true` for public AppNeta tenants. Only flip to `false` for on-prem AppNeta with a self-signed cert. |

---

## `da-proxy.properties` — Data Aggregator WebServices *(required if you configure AppNeta)*

Despite the name, this is WeatherMap's own same-origin JSP proxy
(same pattern as `spectrum-proxy.properties` and
`appneta-proxy.properties`) — it's unrelated to any reverse proxy you
run in front of the Data Aggregator itself. If you're looking for
that instead, see [Reverse proxy configuration](#reverse-proxy-configuration)
below.

This is specifically the Data Aggregator's `/rest/` WebServices path —
needed for the **Network Path → PC deep-link** in the AppNeta path
popup, since PC OData doesn't expose AppNeta path inventory. Device
inventory and metrics are a separate, always-on path (the Data
Aggregator via PC's OData API) that needs no configuration at all —
this file is only about the `/rest/` path deep-link. The Data
Aggregator itself is always deployed alongside NetOps Portal, so if
you're already configuring AppNeta there's no reason to skip this.
Same template pattern:

```bash
cp da-proxy.properties.example da-proxy.properties
# then edit da-proxy.properties — fill in your values
```

| Key | What to set |
|---|---|
| `da.target.url` | Full URL of the DA's `/rest/sdn/networkpath/filtered/` endpoint. If Performance Center can reach the Data Aggregator directly, point this straight at it. If not, this goes through a reverse proxy instead — see [Reverse proxy configuration](#reverse-proxy-configuration) below. |
| `da.user` / `da.password` | Same credentials you use to log into NetOps Portal. Browser never sees them. Auto-obfuscated on disk after the first request. |
| `da.ssl.verify` | `true` for production with a valid cert, `false` for self-signed dev certs. |

If this file is missing the path popup just falls back to a plain-text
title — paths still render, links don't.

---

## `ncm-proxy.properties` — NCM configuration compliance *(optional)*

Only needed if you use DX NetOps Network Configuration Manager (NCM)
and want each device's configuration-compliance status on the map.
**Without this file, WeatherMap shows nothing about compliance** — no
Compliance tab, no warnings, no Non-Compliant Devices filter. Tested
with NCM 25.4.

```bash
cp ncm-proxy.properties.example ncm-proxy.properties
# then edit ncm-proxy.properties — fill in your values
```

| Key | What to set |
|---|---|
| `ncm.base.url` | NCM's web application URL **as reached from the Portal server**, including the `/ncm-webapp/` path, e.g. `https://ncm-host.example.com:8880/ncm-webapp/`. A public or load-balanced NCM address often doesn't serve the REST API; use the address the Portal server can reach directly. |
| `ncm.user` / `ncm.password` | An NCM account that can read devices and audit events. Browser never sees them. Auto-obfuscated on disk after the first request. |
| `ncm.ssl.verify` | `true` to verify NCM's certificate (production, with NCM's cert in the container's truststore), `false` for a self-signed lab cert. |

The proxy only reads from NCM: the device list (each device's current
compliance status) and the "Device Compliant" / "Device NonCompliant"
audit events (which policies failed). It accepts a fixed set of
requests from the browser and builds every NCM query itself, so a
Portal user can't use it to read anything else from NCM.

**The "View in NCM" link** uses a separate setting, `ncm.uiBaseUrl` in
`runtime-config.json` — the NCM web UI address as reached **from users'
browsers**, e.g. `https://ncm.example.com`. It's often not the same as
`ncm.base.url`. Leave it `null` to hide the links. `setup.sh` asks for
both.

**How map devices are matched to NCM:** by host name (full name, then
the part before the first dot), then by management IP address. If two
NCM devices share a name or IP, that device shows **Not in NCM**
rather than risk showing another device's status.

---

## Changing a `.properties` file later needs a restart

Each proxy JSP (`spectrum-proxy.jsp`, `appneta-proxy.jsp`,
`da-proxy.jsp`, `ncm-proxy.jsp`) loads its `.properties` file **once per JVM lifetime**
— on the first request it serves — and caches the values in a static
field. Editing the file afterward has no effect until Performance
Center restarts:

```bash
sudo systemctl restart caperfcenter_console
```

(Service name on a stock install; confirm yours with
`systemctl list-units --type=service | grep -i caperfcenter`.)

Configuring a fresh deployment for the first time needs no restart —
nothing has been cached yet. The restart only matters when you're
*correcting* a value that the app has already read. Symptom if you
skip it: the proxy keeps failing against the **old** value, e.g. a
`502 Proxy error: Connection refused` pointing at a host/port you
already fixed on disk.

`runtime-config.json` behaves differently — the browser fetches it on
every page load, so those edits apply on a plain refresh.

---

## Portal CSP requirements

NetOps Portal sets a strict Content Security Policy on App View
responses that by default blocks the external image / fetch origins
WeatherMap relies on. Configure it via the **SSO Configuration Tool
(SsoConfig)**, which sets the header directly on NetOps Portal itself:

1. On the Performance Center host, run `./SsoConfig` from
   `<installation_directory>/PerformanceCenter`.
2. Navigate: **DX NetOps** → **NetOps Portal** → **Remote Value** →
   option **24. Custom HTTP headers to be added to our responses**.
3. Paste the value below into that field, substituting your own
   Spectrum / AppNeta / Data Aggregator hostnames where applicable.

> ⚠️ **Paste the value only — never the option's label.** The value
> must begin with `Content-Security-Policy:`. Option 24's own title,
> *"Custom HTTP headers to be added to our responses"*, is menu text,
> and it is easy to capture by accident when copying the current
> setting off the screen (or out of a document) to edit it.
>
> If it ends up saved as part of the value, Performance Center emits
> an HTTP header whose **name** is that phrase. Spaces are illegal in
> a header field-name (RFC 7230), so strict clients reject every
> response: `/sso/sign-in.jsp` returns **500**, Portal login fails,
> and SsoConfig itself reports *"Cannot connect to the DX NetOps SSO
> Web Service. Check if DX NetOps is running and retry"* — even
> though SSO is healthy and listening. That error is misleading:
> the service is fine, its own responses are simply unparseable.
>
> **This locks you out of the tool you would fix it with**, since
> SsoConfig talks to that same web service. `SsoProperty.sh` is no
> help either — it needs a REST token from the UI you can no longer
> reach. Recovery then means editing the `Custom.Headers` rows of
> `performance_center_properties` directly (in **both** the
> `netqosportal` and `em` databases), which needs the MySQL
> credential or a `--skip-grant-tables` restart.
>
> To confirm a save went in cleanly, check the response headers:
> ```bash
> curl -sk -D - -o /dev/null http://<portal-host>:8181/pc/ | grep -i 'custom http'
> ```
> Any output at all means the label was captured — expected result is
> nothing.

```
Content-Security-Policy: default-src 'self'; script-src 'self' *.ipce.broadcom.com:* 'unsafe-inline' 'unsafe-eval'; connect-src 'self' *.ipce.broadcom.com:* api.rainviewer.com:* https://ornl.opendatasoft.com ws: wss: https://api.openweathermap.org; img-src 'self' data: https://*.tile.openstreetmap.org https://tile.openweathermap.org https://openweathermap.org https://tilecache.rainviewer.com; style-src 'self' 'unsafe-inline'; base-uri 'self'; frame-ancestors 'self'; font-src 'self'; frame-src 'self';|X-Frame-Options: SAMEORIGIN|X-Content-Type-Options: nosniff|X-XSS-Protection: 1; mode=block|Referrer-Policy: strict-origin|Feature-Policy: 'none'|Strict-Transport-Security: max-age=31536000; includeSubDomains; preload
```

Notes on this value:
- **`X-Frame-Options`, `X-Content-Type-Options`, `X-XSS-Protection`,
  `Referrer-Policy`, `Feature-Policy`, `Strict-Transport-Security`**
  are general portal security hardening, unrelated to WeatherMap.
  Include or drop them based on your own security posture.
- **`Feature-Policy: 'none'`** is deprecated syntax (superseded by
  `Permissions-Policy`) and isn't valid as a bare `'none'` value on its
  own — likely inert as written. Reproduced here because it's what's
  actually deployed, not because it's a recommended pattern.
- Whether saving this setting requires a NetOps Portal restart to take
  effect isn't documented — verify in your own environment.
- **The Wildfires overlay needs `https://services3.arcgis.com` (US) and
  `https://geoserver.cwfif.nrcan.gc.ca` (Canada) in `connect-src`** (not
  in the value above, which predates them). Until they are added, the
  browser blocks them and the overlay stays empty for that country; the
  console shows a CSP `connect-src` violation. The two load independently:
  one blocked does not hide the other.

### Origins WeatherMap needs

| Origin | CSP directive | Why |
|---|---|---|
| `https://*.tile.openstreetmap.org` | img-src | OSM base map tiles |
| `https://tile.openweathermap.org` | img-src | Weather overlay tiles |
| `https://openweathermap.org` | img-src | Weather condition icons in the popup |
| `https://api.openweathermap.org` | connect-src | Current-conditions API |
| `api.rainviewer.com` | connect-src | RainViewer available-timestamps API |
| `https://tilecache.rainviewer.com` | img-src | RainViewer radar tile images |
| `https://ornl.opendatasoft.com` | connect-src | ODIN power-outage API |
| `https://services3.arcgis.com` | connect-src | NIFC wildfire perimeters and incident locations |
| `https://geoserver.cwfif.nrcan.gc.ca` | connect-src | CWFIS Canadian wildfire locations |
| `https://api.ioda.inetintel.cc.gatech.edu` | connect-src | IODA, for the ISP outage check. **Only if you enable `ispOutages`**; it's not in the example value above. Without it the popups say ISP outage data is unavailable. It is the only outside host the ISP check uses: ISPs found on Spectrum interfaces (`fromInterfaces`) or AppNeta traceroutes (`fromAppNeta`) are fetched through the shipped proxies and need no entry. |

The Spectrum, AppNeta, and Data Aggregator APIs don't need CSP entries
— they're proxied same-origin through the shipped JSPs.

---

## Reverse proxy configuration

*Most customers don't need this section.* Everything above assumes
Performance Center can reach Spectrum and the Data Aggregator
directly. Skip this unless that's not true in your environment — e.g.
a firewall only allows a shared reverse proxy to reach those hosts.

### Spectrum

If Performance Center can't reach Spectrum directly, add this to your
existing reverse proxy:

```nginx
location /spectrum/ {
    proxy_pass https://<spectrum-host>:8443/spectrum/;
    proxy_set_header Authorization "Basic <base64 user:pass>";
    proxy_ssl_verify off;
}
```

Then in `appConfig.properties`, comment out the default `url=` line
and uncomment the `&proxy=nginx` one (both are already present in the
file, with matching comments):

```properties
# Option A — JSP Proxy (default)
#url=index.html?id={ItemIdDA}&startTime={TimeStartUTC}&endTime={TimeEndUTC}

# Option B — nginx reverse proxy
url=index.html?id={ItemIdDA}&startTime={TimeStartUTC}&endTime={TimeEndUTC}&proxy=nginx
```

With this option, `spectrum-proxy.properties` isn't used at all — the
credentials live in your reverse proxy's own config instead.

### Data Aggregator

The Data Aggregator typically sits behind its own nginx server block.
Three `location` blocks matter here, each needed for a different
reason:

- **`/sso`** — the Data Aggregator's own auth handshake back to
  NetOps Portal. Pre-existing DA/Portal plumbing, unrelated to
  WeatherMap.
- **`/odataquery`** — what lets Portal's own OData4 service reach the
  Data Aggregator to serve device/metric data. Also pre-existing,
  unrelated to WeatherMap — but without it, WeatherMap's map is blank
  regardless of anything else being configured correctly.
- **`/rest/`** — the one WeatherMap-specific addition. Needed only if
  you configured `da-proxy.properties` (AppNeta path deep-links).

A full example server block, showing where `/rest/` fits alongside the
other two:

```nginx
server {
    listen       443 ssl http2;
    listen       [::]:443 ssl http2;
    server_name  <DA-frontend-host>;
    root         /usr/share/nginx/html;
    ssl_certificate "/etc/nginx/certs/fullchain.pem";
    ssl_certificate_key "/etc/nginx/certs/privkey.pem";

    location /odataquery {
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header Host    $host:$server_port;
        proxy_pass https://<DA-internal-host>:8582/odataquery;
    }
    location /sso {
        proxy_set_header X-Forwarded-host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header Host    $host:$server_port;
        proxy_pass  https://<PC-internal-host>:8382/sso;
    }
    # In order to reach /rest/sdn/networkpath in DA
    location /rest/ {
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header Host    $host:$server_port;
        proxy_pass https://<DA-internal-host>:8582/rest/;
    }
}
```

Notes:
- **Port depends on whether your Data Aggregator uses SSL:** `8582`
  when it does, `8581` when it doesn't. Both have been observed in
  working deployments — check yours rather than assuming. A quick way
  to tell, run from the Performance Center host: `curl -sk -o /dev/null
  -w '%{http_code}\n' https://<DA-host>:8582/rest/sdn/networkpath/filtered/`
  and the same against `http://<DA-host>:8581/...`. A `401` is the
  healthy answer (reachable, wants credentials); `000` means wrong
  scheme or port.
- Once `/rest/` is added, the URL set in `da.target.url` becomes
  `https://<DA-frontend-host>/rest/sdn/networkpath/filtered/`.
- Apply with `sudo nginx -t && sudo systemctl reload nginx`.

---

## Known limitations by Performance Center version

**SD-WAN tunnel metrics need the `sdntunnelmfs` navigation property.**
WeatherMap colors tunnel lines by jitter / latency / packet loss,
which it reads by expanding `sdntunnelmfs` on the `sdntunnel` entity.
Not every Performance Center version exposes that property — on one
verified install, `sdntunnel` offered only `groups`, `sdndevice`,
`sdnvirtualinterface`, and `sdnslapaths`.

WeatherMap detects this automatically and degrades instead of failing:
it retries the query without the metrics expansion, so tunnels still
render (uncolored), and shows a banner naming the missing property.
The Sites legend shows the tunnel list with `—` for each metric.

To check your own environment, open this in a browser tab while logged
into the Portal and search for `sdntunnel`:

```
http://<portal-host>:<port>/pc/odata4/api/$metadata
```

If the `<EntityType Name="sdntunnel">` block has no
`NavigationProperty` whose name ends in `mfs`, tunnel metric coloring
won't be available on that version.

**Device CPU, memory and availability depend on those metrics being polled.**
CPU and memory come from the device-level `cpuandmemorymfs` family on the
devices query, or, for devices that report them per component, from
`cpumfs` (per CPU) and `memorymfs` (per memory pool), averaged across the
device's CPUs or pools as Performance Center's own gauges do. The
Availability line comes from `availabilitymfs`; a device with no
availability (one that is down has none) shows `reachabilitymfs` instead,
labelled "Reachability". A device polled for none of these shows "not
available". This is an inventory/polling condition in Performance Center,
not a WeatherMap setting. Devices still render on the map regardless
(position comes from lat/long, color from alarm severity).

**AppNeta path targets are left out of the Devices layer.** Performance
Center lists them as devices (no IP address, no protocols, nothing
polled). With `includeAppNeta` off (the default) they are hidden along
with the AppNeta monitoring points; the AppNeta MPs overlay still shows
them as targets. Clicking a target globe lists each target, linked to its
Performance Center page, and under it each path that ends there, linked to
that path's Network Path page.

---

## Reference: other files you can tweak

### `appConfig.properties` — portal-facing metadata

```properties
appName=NetOps WeatherMap
description=...
url=index.html?id={ItemIdDA}&startTime={TimeStartUTC}&endTime={TimeEndUTC}
height=700
supportedContext=nc
```

Controls the iframe URL the portal navigates to (`{ItemIdDA}`,
`{TimeStartUTC}`, `{TimeEndUTC}` are substituted at runtime) and the
App View's display name/height in the portal picker.

**Sizing the App View panel:**
- **Height** — the panel is a fixed height in pixels; the map fills it
  but doesn't stretch to the browser window, so on a large screen you
  may see empty space below it.
  - *Existing panels:* change the height in the Portal's **dashboard
    settings** for that panel: the panel's gear icon → **Edit...** →
    **Height**, then **Save**. No file edit or redeploy needed.
    **Apply Changes** in the same window decides who gets the new
    height:
    - **My User Account** (the default) — only you, in every session.
    - **Current Session** — only you, until you log out.
    - **For All Tenant Users** — everyone who opens that dashboard. Use
      this for shared or NOC dashboards; a wall screen logged in as
      another user won't see a height saved under your account.
  - *Default for new panels:* set `height` here. NetOps Portal reads it
    only when the widget is *added* to a dashboard and then stores it
    in that dashboard's own config, so editing this file doesn't resize
    panels that already exist.
- **Full screen** — for a wall screen or a bigger map, use the panel's
  gear icon → **Generate URL...**. It gives a link that opens WeatherMap
  on a page of its own, keeping the height set for that panel on the
  dashboard.
- **Width** — not controllable from here. There's no `width` key (the
  Portal's own bundled App Views don't use one either); the panel
  simply fills whatever dashboard column it sits in. To make it
  narrower, change the dashboard **page layout** to multi-column in
  the Portal UI and place the App View in one of the columns.

### `runtime-config.json` — runtime values

Fetched by the App View at startup. Change a value, save, hard-refresh
the iframe — no build needed.

**Set these to switch a feature on:**
- **`owmApiKey`** — ships empty (`""`), which hides the Precipitation,
  Temperature, Wind and Clouds layers and the popup's Weather tab.
  Paste your own free OpenWeatherMap key to switch them on — `setup.sh`
  asks for it, and the README explains
  [how to get one](../README.md#getting-an-openweathermap-api-key).
  (Releases up to v1.1.5 shipped a shared key here. If you're upgrading
  and never replaced it, those layers disappear until you add yours.)
- **`triageViewPageId`** — ships as `null`, which hides the
  "Investigate in Triage View" links. Set it to your own Performance
  Center's Triage View page id to enable them; find it by opening
  Triage View in your Portal and reading the page id out of the URL.
  `setup.sh` prompts for this along with the backend proxy settings.
  (Releases before v1.0.4 shipped a specific dev environment's page id
  here rather than `null`, so the links pointed at a page that doesn't
  exist on your Portal. If you're upgrading, check this value.)

**Worth checking before going live:**
- **`odata.topLimit`** — ships at `500`. If your target group has more
  devices than this, they'll be silently truncated. Check your device
  count and raise this if needed.

| Key | Purpose |
|---|---|
| `owmApiKey` | Your OpenWeatherMap API key, for the Precipitation / Temperature / Wind / Clouds layers and the popup's Weather tab. Empty hides them. *See above.* |
| `devices.refreshIntervalMs` | How often the device list (and CPU / memory / availability) is reloaded in the background. Default 5 minutes. |
| `alarms.refreshIntervalMs` | How often alarms (marker colors) are reloaded in the background. Default 1 minute. Each refresh is a single Spectrum request; the per-device lookups behind it are redone only with the device list. |
| `mapDefaults.center` / `.zoom` | Initial map view before devices load. Defaults to the continental US. |
| `clusterRadius` | Pixel radius for marker clustering. Lower = clusters break apart sooner as you zoom in. |
| `odata.topLimit` | Maximum devices returned per OData query. *Worth checking before going live — see above.* |
| `odata.resolution` | OData metric aggregation resolution (e.g. `RATE`, `HOUR`). |
| `powerOutages.apiUrl` | ODIN dataset endpoint for power-outage polygons. Defaults to the public ORNL mirror. |
| `powerOutages.maxRecords` | Pagination cap for ODIN. 5000 covers nationwide storms comfortably. |
| `wildfires.perimetersUrl` / `.incidentsUrl` | NIFC WFIGS query endpoints for current US fire perimeters and incident locations. Remove both to turn the US off. Remove the whole `wildfires` section to turn the overlay off. |
| `wildfires.canadaUrl` | CWFIS web service for current Canadian fires. Remove it (or leave it empty) to turn Canada off. |
| `wildfires.nearbyMiles` | `0` (default): only devices **inside** a fire perimeter get a wildfire banner, like Power Outages. A positive number also flags devices within that many miles of a fire. **Canadian fires have no perimeters, so they flag devices only when this is set.** |
| `wildfires.refreshIntervalMs` | How often fires are reloaded. Default 15 minutes. |
| `triageViewPageId` | The Performance Center page id for Triage View in **your** environment. **Must change before going live — see above.** Leave `null` to hide the deep-links. |
| `ncm.uiBaseUrl` | NCM web UI address as users' browsers reach it, for the "View in NCM" links. `null` hides them. Only used when `ncm-proxy.properties` is configured. |
| `ncm.refreshIntervalMs` | How often compliance is reloaded. Default 15 minutes; compliance changes when NCM audits, not minute to minute. |
| `ncm.lookbackDays` | How far back to look for the audit event that lists a device's failed policies. Default 365. |
| `tunnels.refreshIntervalMs`, `appnetaPaths.refreshIntervalMs`, `rainviewer.refreshIntervalMs`, `powerOutages.refreshIntervalMs` | How often SD-WAN tunnels (default 1 minute), AppNeta paths (1 minute), radar frames (10 minutes) and power outages (10 minutes) reload. |
| `defaultLayers` | Which map layers are switched on for someone opening WeatherMap for the first time. See [Choosing which layers start on](#choosing-which-layers-start-on-defaultlayers) below. |
| `showAppNetaPaths` | Whether the **AppNeta MPs** layer is offered in the Network menu at all. `false` removes the checkbox (and `defaultLayers.appneta` is then ignored). |
| `ispOutages` | The ISP outage check (proof of concept, off by default). See [ISP outages](#isp-outages-ispoutages--proof-of-concept) below. |
| `includeAppNeta` | Whether AppNeta Monitoring Points and path targets also appear as ordinary pins in the **Devices** layer. Leave `false`: they aren't real network devices, and the AppNeta MPs layer already draws them. |

**About the refresh intervals.** They keep WeatherMap current without
reloading the page, so a NOC screen doesn't need Portal auto-refresh.
Each device refresh also moves the metrics window forward: if the
dashboard's time range ends at about the time the map loaded (a "last
hour"-style range), CPU, memory and availability are fetched for the
same length of time ending *now*. A fixed range in the past stays as it
is. Values are in milliseconds
(`60000` = one minute). `0` turns that refresh off — the data loads
once per page load. Anything under 10 seconds is treated as 10 seconds,
so a slip like `60` (meant as seconds) can't flood Performance Center
or Spectrum with requests. A missing value uses the default.

### Choosing which layers start on (`defaultLayers`)

**What it is.** A list of every map layer with `true` (on) or `false`
(off). It decides which checkboxes in the **Env** and **Network** menus
are ticked when someone opens WeatherMap for the first time.

**Why it exists.** Different teams care about different layers. A
team that lives in SD-WAN wants tunnels on from the start; a team
watching storm season wants radar and power outages. `defaultLayers`
lets you pick the starting point for everyone in one place, without a
rebuild.

**How it fits with what users click.** WeatherMap decides each layer's
starting state from three sources. Each one overrides the one before
it:

1. **Built-in defaults** — Weather Radar, Power Outages, Wildfires and
   Devices on, everything else off. This applies if `defaultLayers` is missing (for example, if you
   restored a `runtime-config.json` from an older release). Releases
   before v1.1.6 started with Precipitation instead of radar; radar is
   free and needs no key, Precipitation needs an OpenWeatherMap key.
2. **`defaultLayers` in `runtime-config.json`** — your choice for
   everyone.
3. **The user's own choices** — saved in their browser (local storage)
   whenever they tick or untick a layer. These are personal and stay on
   that browser.

So `defaultLayers` is what a **new** user sees, and what anyone sees
after clicking **Reset to defaults** in a layer menu. It doesn't
override layers a user has already chosen — that would defeat the
point of remembering them.

**How to change it.**

1. On the Portal server, open `runtime-config.json` in the deployed
   folder (`<PC_HOME>/PC/webapps/pc/apps/user/WeatherMap/`).
2. Set the layers you want on to `true` and the rest to `false`.
3. Save, and check the file is still valid JSON — one stray comma and
   the map won't load (the banner says *Failed to load
   runtime-config.json*):
   ```bash
   python3 -m json.tool runtime-config.json > /dev/null && echo OK
   ```
4. Refresh the map. No rebuild or restart is needed: the browser fetches
   this file fresh on every page load.
5. To see the result as a new user would, open a private/incognito
   window, or click **Reset to defaults** in either layer menu. Your own
   saved choices otherwise take priority.

**The keys**, and the menu label each one controls:

| Key | Menu | Layer |
|---|---|---|
| `precipitation` | Env | Precipitation |
| `temperature` | Env | Temperature |
| `wind` | Env | Wind |
| `clouds` | Env | Clouds |
| `radar` | Env | Weather Radar |
| `outages` | Env | Power Outages |
| `wildfires` | Env | Wildfires (only when `runtime-config.json` has a `wildfires` section) |
| `devices` | Network | Devices |
| `tunnels` | Network | SD-WAN Tunnels |
| `appneta` | Network | AppNeta MPs |
| `ncmFilter` | Network | Non-Compliant Devices |
| `ispOutages` | Env | ISP Outages (all ISP information: the popup and hover line, and the purple squares) |

**Rules to know:**
- **`outages` and `wildfires` also control the popup warnings.** Unticked,
  a device's popup no longer says "possible power outage" or names a
  nearby wildfire. Both ship `true` for that reason; set one to `false`
  only if you want neither its map layer nor its warnings by default.
- **Only `true` and `false` count.** A misspelled key, or a value like
  `"yes"` or `1`, is ignored and that layer keeps its built-in default.
  This keeps a typo from breaking the map — but it also means a typo
  fails quietly, so double-check spelling if a layer doesn't change.
- **`tunnels` and `ncmFilter` switch `devices` on too.** Tunnels are
  drawn between device pins, and Non-Compliant Devices is a filter on
  the Devices layer, so neither makes sense with Devices off.
- **`precipitation`, `temperature`, `wind` and `clouds` need an
  `owmApiKey`.** Without a key those four layers aren't in the menu at
  all, so setting them to `true` has no effect.
- **`appneta` needs `showAppNetaPaths: true`.** If the AppNeta MPs
  layer isn't offered at all, it can't start on.
- **`ncmFilter` only appears once NCM is configured** (see
  [`ncm-proxy.properties`](#ncm-proxyproperties--ncm-configuration-compliance-optional)).
  Until then the setting has no effect.
- **`ispOutages` only appears once the ISP outage check is enabled** (see
  [ISP outages](#isp-outages-ispoutages--proof-of-concept)). It ships
  `true`, so the squares show as soon as you enable the check.
- **Upgrading replaces this file.** Back up your `defaultLayers` block
  before uploading a new release, and re-apply it afterwards — see
  *Upgrading an existing install* in the README.

> **Not the same as `includeAppNeta` or `showAppNetaPaths`.** All three
> mention AppNeta, but they answer different questions.
> `showAppNetaPaths` decides whether the AppNeta MPs checkbox exists.
> `defaultLayers.appneta` decides whether that checkbox starts ticked.
> `includeAppNeta` decides whether AppNeta probes are *also* mixed into
> the Devices layer as if they were network devices — normally you want
> that `false`.

### ISP outages (`ispOutages`) — proof of concept

**What it answers.** "Is my site's ISP down?" — for sites whose
internet providers you list, or that WeatherMap finds on your WAN
interfaces or AppNeta paths (see
[Finding the ISPs automatically](#finding-the-isps-automatically)). It is
off until you enable it.

**Where the data comes from.** [IODA](https://ioda.inetintel.cc.gatech.edu/),
a research project at Georgia Tech that watches every network on the
internet from three angles: routing (BGP), active probing, and a network
telescope. The browser asks IODA directly (no key needed), so the Portal
CSP must allow `https://api.ioda.inetintel.cc.gatech.edu` in
`connect-src` (see [Origins WeatherMap needs](#origins-weathermap-needs)).

**How to enable it.** In `runtime-config.json`, set `enabled` to `true`
and list your sites, switch on one of the automatic sources, or both.
Each site entry says which devices it covers and which networks (by AS
number) serve them:

```json
"ispOutages": {
  "enabled": true,
  "refreshIntervalMs": 900000,
  "sites": [
    { "match": "CHI-*", "isps": [ { "asn": 7922, "name": "Comcast" }, { "asn": 7018, "name": "AT&T" } ] },
    { "match": "DAL-RTR-01", "isps": [ { "asn": 20115, "name": "Spectrum" } ] },
    { "match": "TOR-*", "region": "CA-ON", "isps": [ { "asn": 812, "name": "Rogers" } ] }
  ]
}
```

| Field | Meaning |
|---|---|
| `match` | A device name, or a name prefix ending in `*` (`CHI-*` covers `CHI-RTR-01`, `chi-sw-02`, …). Not case-sensitive. A device matching several entries gets all their ISPs. |
| `isps[].asn` | The provider's AS number, written `7922` or `"AS7922"`. Large providers have several; list the one(s) your circuits are on. |
| `isps[].name` | The name shown in the popup. Optional; defaults to `AS<number>`. |
| `region` | Optional. The site's state or province as an ISO 3166-2 code (`US-IL`, `CA-ON`). Only needed when a device's coordinates are wrong or missing; otherwise the region comes from its coordinates. |
| `refreshIntervalMs` | How often IODA is asked. Default 15 minutes (`900000`). |

Save, check the JSON is valid, and refresh the map. Entries without a
`match` or without a valid AS number are ignored.

**Finding a provider's AS number.** Ask the provider or check your
circuit paperwork. You can also search IODA by name, for example:
`https://api.ioda.inetintel.cc.gatech.edu/v2/entities/query?entityType=asn&search=comcast`. It lists
every network with that name (30 for Comcast), so confirm with the
provider which one your circuits are on.

#### Finding the ISPs automatically

Two optional sources add ISPs without a `sites` entry. Each one ties an
ISP to **the one device that carries it** — the edge router with the
tagged WAN interface, or the AppNeta Monitoring Point. Other devices at
the same site (switches, access points) show no ISP information. Both are
off by default, and they add to `sites`; they don't replace it.

```json
"ispOutages": {
  "enabled": true,
  "sites": [],
  "fromInterfaces": {
    "attribute": "0x12c03",
    "names": { "Comcast": 7922, "AT&T": 7018, "Verizon": 701 }
  },
  "fromAppNeta": true
}
```

| Field | Meaning |
|---|---|
| `fromInterfaces.attribute` | The Spectrum attribute that holds the ISP, as a hex id (`0x…`): for example `0x12c03` (User Asset Description), `0x11f7e` (ifAlias), or a custom attribute. WeatherMap reads it on every model in Spectrum (one query per refresh) and keeps the values on the map's devices and their interfaces. Anything that isn't a `0x…` id is refused. `null` switches this source off. |
| `fromInterfaces.names` | Optional. Provider names to look for when a value has no AS number, each with its AS number. A name only matches as a whole word, not case-sensitive (`"Comcast"` matches "WAN - comcast circuit 81-552"; `"ATT"` does not match "Seattle"). |
| `fromAppNeta` | `true` to use AppNeta: for each Monitoring Point on the map, WeatherMap reads the latest traceroute of its paths and takes the **first hop on a public network** — the ISP its traffic actually leaves through. |

**Writing the ISP on an interface.** Any text that contains the AS number
works; the convention used in the lab is `ISP: Comcast (AS7922)`. The
words just before the AS number become the name shown. Several ISPs can
share one value (`Comcast AS7922; AT&T AS7018`). Without an AS number,
the value is matched against `names`. Spectrum names interface models
`<device>_<interface>`, which is how a value is tied to its router; a
value on the device model itself also counts.

**AppNeta.** Traffic from one Monitoring Point can leave through different
ISPs on different paths (a site with broadband and wireless), so
WeatherMap traces one path per Monitoring Point and AppNeta ISP name. If
that path has no traceroute, or its route never reaches a public network
(an internal target), it tries the next path with the same ISP name, up
to three. At most 60 paths are traced per refresh, each costing one or
two AppNeta requests. Monitoring Points are drawn by the AppNeta layer,
so their ISP status shows in the **bullseye popup**, not on a device
marker. The name shown is the network's own (for example *Level 3
Parent* for Lumen). This needs the `appneta-proxy.jsp` shipped with this
version, which allows the two traceroute requests.

**No extra CSP entry.** Both sources are fetched through the App View's own
proxies (`spectrum-proxy.jsp`, `appneta-proxy.jsp`), so the browser only
talks to the Portal for them. The only outside host the ISP check needs
is IODA (see [Origins WeatherMap needs](#origins-weathermap-needs)).
Checked on the lab Portal on 2026-12-21: a full ISP refresh contacted the
Portal (64 requests, 62 of them through the proxies) and IODA (4),
nothing else.

**In the popup** each ISP found this way says where it came from:
*Comcast (AS7922, WAN vni-0/0.0)*, *Level 3 Parent (AS3549, AppNeta first
hop)*. If a source can't be reached, the others still work and the
browser console says which one failed.

**What operators see.**
- **Popup, Site Info tab** — for every device with ISPs listed or found
  (the AppNeta bullseye popup for Monitoring Points), one of:
  - *ISP outage reported*: each affected provider, the region
    ("Illinois", "United States", or "network-wide"), since when, how
    far the network's signal fell, and which IODA sources saw it;
  - *No outage reported (IODA, checked 10:45)*;
  - *Outage data unavailable*, with the reason, when IODA can't be
    reached (for example, the CSP entry is missing).
  Outages that ended in the last 24 hours are listed as *Recovered*.
- **A purple square** at the bottom-left of an affected device's
  marker, and on the cluster bubble it's in.
- **"ISP Outages (n)"** in the Env menu, below Power Outages: the number of distinct
  outages affecting the devices shown. It reads *(unavailable)* when
  IODA can't be reached. Unticking it switches the check off for that
  user: no ISP line in popups or hover text, no purple squares, and no
  requests to IODA. Ticking it again fetches straight away.

**Which outages are shown.** IODA flags far more than customer-visible
outages: in 90 days of events for 20 large US providers, none was a real
provider-wide outage. WeatherMap shows an event only if all three hold:
1. it is happening now;
2. the network's signal fell at least 20% below its own level before
   the event;
3. it isn't an IODA measurement glitch — one data source reporting five
   or more unrelated networks failing in the same minutes. To see such
   glitches even when you list only one or two providers, WeatherMap
   also asks about 20 large US networks every time. They are never shown
   unless one of your sites lists them.

**Regions.** IODA reports outages for a whole network and for a network
within a US state or Canadian province. WeatherMap finds each device's
state or province from its coordinates, using boundaries bundled in the
App View (`ioda-regions-us-ca.json`, about 300 KB, loaded only when the
check is enabled). Outside the US and Canada only network-wide outages
are matched. A site just across a border (within about 10 km of the
simplified boundary) can be put in the wrong region; set `region` for it.

**Limits of this proof of concept.**
- IODA sees networks going **dark** — unreachable, or routes withdrawn.
  It does not see failures where the network stays reachable but a
  service breaks: AT&T's nationwide mobile outage of 22 February 2024
  did not appear in IODA at all.
- IODA is research data with no service guarantee. If it is slow or
  down, the map works as usual and the popups say the data is
  unavailable.
- **Licence:** IODA's data is "Copyright Georgia Tech Research
  Corporation, All Rights Reserved". It is used here for evaluation;
  clear its terms before offering this feature to customers.

---

## Troubleshooting

**App Deployment: "Apps that contain invalid files are not allowed"** —
the upload page checks every file in the zip against an extension
allowlist and rejects the whole archive if any file misses, without
naming it. WeatherMap ships `.sh`, `.csv`, `.jsp`, and
`.properties.example` files. Add the missing extensions to
`appDeploymentExtensionWhitelist` in
`<PC_HOME>/PC/webapps/pc/WEB-INF/cfg/portal.console.properties`, then
restart `caperfcenter_console`. The value is a **complete replacement
list** — append to the existing line rather than replacing it. Full
steps are in the README under
[Install](../README.md#install).

**App Deployment: "App with … exists in {2}. To upgrade, select
'Replace existing apps'"** — expected when the app is already
deployed. Nothing is written until you tick the box, so a rejected
upload leaves your install untouched. The literal `{2}` and the
truncated path are a cosmetic Portal display bug, not a sign of
anything wrong with your zip.

**Backend config disappeared after re-deploying through App
Deployment** — "Replace existing apps" **deletes the folder and
re-extracts it**, removing every file that isn't in the zip. That
includes `spectrum-proxy.properties`, `appneta-proxy.properties`,
`da-proxy.properties`, and `ncm-proxy.properties`, since releases never
ship real credentials.
Re-run `setup.sh` or restore your backup — back them up *before* the
upload, since the delete happens as soon as you click **Add**.

`runtime-config.json` is reset too, but for a different reason: it
ships *in* the zip, so the upload overwrites it with the release
default. `triageViewPageId` is the value people notice — Triage View
deep-links stop appearing. `ncm.uiBaseUrl` resets too, so the "View in
NCM" links disappear. Re-apply your changes rather than restoring
an old copy of the file, which would drop any settings a new release
added.

**`./setup.sh` fails with `Permission denied`** — deploying through
App Deployment strips the executable bit. Run `bash setup.sh` instead.

**Portal login fails and SsoConfig says "Cannot connect to the DX
NetOps SSO Web Service" — but the service is running** — the CSP value
was saved with option 24's label prefixed to it, so every response
carries an illegal header name. Confirm with:

```bash
curl -sk -D - -o /dev/null http://<portal-host>:8181/pc/ | grep -i 'custom http'
curl -sk -o /dev/null -w '%{http_code}\n' http://<portal-host>:8381/sso/sign-in.jsp
```

A `Custom HTTP headers to be added to our responses:` line, plus a
**500** from `sign-in.jsp`, confirms it. Note `systemctl status
caperfcenter_sso` shows *active* throughout and `SSOService.log` stays
clean — the service really is fine, so don't chase it. Recovery and
prevention are under
[Portal CSP requirements](#portal-csp-requirements).

**Status banner: "Failed to load runtime-config.json"** — the file is
missing, malformed JSON, or blocked by CSP. Check the browser console.

**Status banner: "No geo-located devices found"** — the group either
has no devices, or none of them have `Latitude` / `Longitude` set in
NetOps.

**No SD-WAN tunnels showing** — the PC OData query returned no tunnels
for the group, or the call failed. Check DevTools → Network for
`/pc/odata4/api/sdntunnels` and verify the response. (Before v1.1.0, a
large group made this URL too long and Performance Center answered
**400** — 89 devices did on our test Portal. Upgrade if you see that.) If the Sites
legend says "No tunnel data yet", the query succeeded but this group
genuinely has no tunnels between its devices.

**Tunnels render but all gray, no jitter/latency/loss coloring** —
this Performance Center version doesn't expose the tunnel metrics
navigation property. Expected behavior, with a banner explaining it;
see [Known limitations by Performance Center version](#known-limitations-by-performance-center-version).

**Popup Metrics tab empty (no CPU / memory / availability)** — those metrics
aren't being polled for that device. See
[Known limitations by Performance Center version](#known-limitations-by-performance-center-version).

**All markers green / no alarms in popup** — the Spectrum proxy failed.
Open DevTools → Network, look for `spectrum-proxy.jsp`, check the
response. `502 Proxy error` means the JSP reached the backend but
couldn't talk to Spectrum — verify `spectrum-proxy.properties`. `500
Proxy misconfigured` means the JSP couldn't load its properties file.

**No AppNeta MPs / paths showing** — open DevTools → Network, look for
`appneta-proxy.jsp`. A 500 usually means `appneta-proxy.properties` is
missing or has a bad token. A 200 with empty results means the
configured org id has no MPs visible to the token's user.

**Path titles don't link to PC** — the DA proxy isn't responding.
DevTools → Network, look for `da-proxy.jsp`. A 502 usually means the
DA-facing nginx hasn't been configured with a `location /rest/` block
(see [Reverse proxy configuration](#reverse-proxy-configuration)),
or the upstream scheme/port in that block is wrong (**8582** for an
SSL Data Aggregator, **8581** for non-SSL). A 500 means
`da-proxy.properties` is
missing or unreadable. A 200 with an empty `<NetworkPathList/>` means
the DA found no matching paths for the AppNeta path IDs sent.

If nginx and the DA backend both check out but `da-proxy.jsp` still
502s, verify name resolution **from the Performance Center host
itself** — not from your reverse proxy, not from your own machine.
`da.target.url`'s hostname has to resolve and be reachable from
wherever the JSP actually executes; a host being reachable from
elsewhere on the network doesn't guarantee the PC server can reach it
too (DNS zone visibility, `/etc/hosts` entries, and firewall rules can
all differ per host). A quick `curl` of `da.target.url` run directly
on the PC host is the fastest way to confirm.

**No Compliance tab in device popups** — NCM isn't configured:
`ncm-proxy.properties` is missing, which is normal if you don't use NCM.
DevTools → Network shows `ncm-proxy.jsp` answering **404 "NCM not
configured"**; the browser console logs that 404 as a failed request,
which is expected. Creating the file needs no restart: until the proxy
has loaded a file, it checks for one on every request.

**Compliance tab says "Unavailable"** — NCM is configured but the
proxy couldn't load compliance. DevTools → Network, look for
`ncm-proxy.jsp?op=devices`:
- **502 "NCM rejected the configured credentials (HTTP 500) - check
  ncm.user / ncm.password"** — a wrong username or password. NCM
  answers a bad login with **HTTP 500 "Failed to authenticate user"**,
  not 401, so the 500 in the message isn't an NCM outage. Fix the
  credentials and restart Performance Center.
- **502 "NCM login failed: HTTP …"** — NCM's login endpoint returned
  some other error; the message includes the start of NCM's reply.
- **502 "NCM unreachable: …"** — the Portal server can't reach
  `ncm.base.url`. Run `curl -k <ncm.base.url>` **on the Portal server**;
  check you're using the address that serves the REST API (often port
  8880), not a public or load-balanced name.
- **500 "Proxy misconfigured"** — `ncm-proxy.properties` is missing a
  key or unreadable by Performance Center's account.

**A device shows "Not in NCM" but NCM manages it** — its host name and
IP address in NetOps don't match NCM's device name, host name, or
management IP; or two NCM devices share that name or IP, and WeatherMap
won't guess between them.

**Non-compliant device but no failed policies listed** — status comes
from NCM's device record, while the policy names come from NCM's audit
events. If the latest matching event is older than `ncm.lookbackDays`,
or the events request failed, the status still shows but the list is
empty.

**No "View in NCM" link** — `ncm.uiBaseUrl` in `runtime-config.json` is
`null` or not an `http(s)` URL.

**"Investigate in Triage View" link doesn't appear** —
`triageViewPageId` in `runtime-config.json` is null. Set it to the
Triage View page id for your environment.

**No Precipitation, Temperature, Wind or Clouds in the Env menu** — no
OpenWeatherMap key is set: `owmApiKey` in `runtime-config.json` is
empty. That's how WeatherMap ships. Run `bash setup.sh` and paste your
key, or edit the file, then refresh. Getting a key is covered in the
README under
[Getting an OpenWeatherMap API key](../README.md#getting-an-openweathermap-api-key).
Weather Radar works without one.

**Radar looks blurry when zoomed in close** — expected. RainViewer's
free radar stops at a fixed level of detail (its zoom level 7 — about
a US state filling the screen). Zoom in further and WeatherMap stretches the most
detailed radar it has rather than showing RainViewer's grey "Zoom Level
Not Supported" squares.

**Weather overlay tiles don't display** — if the layer isn't in the
menu at all, see the entry above. If a new key was just added, allow a
couple of hours for OpenWeatherMap to activate it. Otherwise
`https://tile.openweathermap.org`
isn't in CSP `img-src`.

**Weather tab says "Couldn't load weather"** — either the OWM API key
in `runtime-config.json` is bad or not yet active (new keys take a
couple of hours; otherwise rotate it), or the portal's CSP isn't
whitelisting OpenWeatherMap. Check the browser console for a CSP
`connect-src` violation on `https://api.openweathermap.org`.

**Power Outages overlay shows no count or stays empty** — first check
the browser console for a CSP `connect-src` violation on
`ornl.opendatasoft.com`. If CSP is fine, note that ODIN coverage is
voluntary — some utilities (notably FPL in Florida, PG&E in Northern
California) don't participate, so absence of polygons in those areas
may be real, not a bug.

**Wildfires overlay stays empty** — check the browser console for a
CSP `connect-src` violation on `services3.arcgis.com` (US) or
`geoserver.cwfif.nrcan.gc.ca` (Canada). If CSP is fine: the overlay
covers the **US and Canada only**, shows **wildfires only** (prescribed
burns are left out), a new or small US fire may have a location but no
mapped perimeter yet, and Canadian fires not updated in 30 days are not
shown. **No banner on Canadian sites** — set `wildfires.nearbyMiles`:
Canadian fires have no perimeters.

**Gray box instead of a map** — CSP is blocking OSM tiles. Confirm
`https://*.tile.openstreetmap.org` is in the portal's `img-src`.

**Changed `defaultLayers` but the map still shows the old layers** —
your browser has saved layer choices from earlier clicks, and those
take priority over `defaultLayers` by design. Click **Reset to
defaults** at the bottom of either layer menu, or open a
private/incognito window, to see the new defaults. If a layer still
doesn't change, check the key's spelling and that the value is a bare
`true` / `false` (not `"true"` in quotes); anything else is ignored.
See [Choosing which layers start on](#choosing-which-layers-start-on-defaultlayers).

**Layer choices aren't remembered between visits** — the browser isn't
keeping WeatherMap's saved settings. Common causes: a private/incognito
window (everything is discarded when it closes), a browser policy that
clears site data on exit, or a policy that blocks site storage
altogether. WeatherMap still works in these cases — it just starts from
`defaultLayers` every time. To check, open DevTools → **Application**
(Chrome/Edge) or **Storage** (Firefox) → **Local Storage** → your
Portal's address, tick a layer, and look for a key starting
`weathermap.layers.v1:`. It's followed by the app's folder and group ID
(for example `weathermap.layers.v1:/pc/apps/user/WeatherMap/:7232`), so
each install and each group's dashboard has its own.

**Weather tab says "Current weather isn't set up on this Portal"** — no
OpenWeatherMap key is set. See *No Precipitation, Temperature, Wind or
Clouds in the Env menu* above.

**CPU / memory / availability don't change between reloads** — check
the dashboard's time range. WeatherMap only moves the window forward
when the range ends at about the time the map loaded, such as "last
hour". A range that ended earlier is treated as a fixed historical view
and its numbers stay the same by design.

**The banner turns amber or red ("Alarms not updated since 5:24 PM")** —
a background refresh is failing, and the map is showing the last data it
got. Amber means WeatherMap is still retrying; red means that data hasn't
updated for three of its refresh intervals, and at least 5 minutes (with
the default intervals: alarms 5 minutes, devices 15). Reload the page first. On a NOC screen with Portal auto-refresh
off, the usual cause is an expired Portal session: the Spectrum proxy then
answers HTTP 404. If a reload doesn't clear it, check the browser's
DevTools console for "Alarm refresh failed" or "Device refresh failed" and
the backend it names. A refresh that comes back with no devices after the
map already showed some is treated the same way, so a bad answer can't
empty the map. Normally the banner shows the time of the last alarm
update, e.g. "67 devices · updated 5:24 PM".

**Map doesn't update unless the page is reloaded** — check the refresh
intervals in `runtime-config.json` (`alarms.refreshIntervalMs`,
`devices.refreshIntervalMs`) aren't `0`. If a background refresh fails,
WeatherMap keeps the last good data on screen and logs a warning in the
browser console (*Alarm refresh failed* / *Device refresh failed*);
the next refresh tries again.

**Old version showing after redeploy** — the browser caches the
iframe's JS bundle. Hard refresh (Ctrl+Shift+R) or use an incognito
window.
