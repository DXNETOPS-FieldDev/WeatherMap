# NetOps GeoView — App View for DX NetOps Portal

> **NetOps GeoView was called NetOps WeatherMap.** Only the name you see has changed. The App View's folder
> (`WeatherMap`), its zip (`WeatherMap.zip`), this repository and every file name are the same as before.
> Users' saved layer choices are kept: they are stored per install folder, which hasn't changed.
>
> **Upgrading from WeatherMap** works like any upgrade (App Deployment with *Replace existing apps*, then
> restore the backed-up settings; see [Upgrading](#upgrading-an-existing-install)). The Portal replaces the app in place: the App View list shows
> *NetOps GeoView* instead of *NetOps WeatherMap*, with no second entry, and existing dashboard panels keep
> working because they point at the install folder. A panel's header keeps the name it had when the panel was
> added (*App View - NetOps WeatherMap*) until an administrator changes it; the dashboard page's own title is
> also set per Portal. Verified on a lab Portal on 2026-12-22.

A geographic, single-pane operations view that puts your network **on the
map** — devices, SD-WAN tunnels, AppNeta paths, alarms, weather, and
power-grid events all in one place — so operators can spot what's going
wrong, *where*, in the first second of looking.

![NetOps GeoView](docs/weathermap-screenshot.png)

---

## Why operators love it

Network outages don't happen in spreadsheets — they happen in physical places.
A circuit slows down because there's a thunderstorm sitting on top of the
branch. Sites in a metro go dark because a utility cut power for
maintenance. A tunnel between two POPs starts dropping packets after a
provider change. **GeoView puts all of that in one view**, so the
operator's first reaction is *"oh, that's why"* instead of *"let me pull
up another tool."*

---

## Features

### See what's down — and where

- **One pin per device, colored by alarm severity.** Critical sites pop
  red the moment DX NetOps sees the event; Major/Minor/Initial roll up
  the same way. No alarm list to scan — the map *is* the alarm list.
- **Marker clustering** at low zoom rolls nearby sites into a bubble
  that inherits the worst severity inside it, so a single red dot at
  continent-scale tells you which region is hurting.
- **Auto-fits to your sites on load** — open the dashboard, see your
  network. No pan-and-zoom dance.
- **Stays current on its own** — alarms refresh every minute, and the
  device list with its CPU, memory and availability every five, inside
  the app, without reloading the page (and without losing where you've
  zoomed). NOC screens no longer need Portal auto-refresh: on a "last
  hour"-style dashboard the metrics keep moving forward with the clock.
  The banner shows when the data last updated, and turns amber or red if
  the background refreshes stop working.

### Understand *why* it's down

- **Animated weather radar, on by default** — the last two hours of
  radar loop over your footprint, so you can line up link events with
  storms moving through. Free from RainViewer, no account or key
  needed.
- **More weather overlays** — precipitation, temperature, wind and
  cloud cover from OpenWeatherMap, plus current conditions in each
  device popup. These need a free OpenWeatherMap API key of your own
  (see [Prerequisites](#prerequisites)).
- **Power-grid outage overlay** — utility-reported outage polygons from
  the public ODIN feed. Click a polygon to see the utility, county,
  meters affected, cause (storm vs scheduled vs equipment), and ETR.
  When a whole metro of devices goes red, this often answers it before
  you've even opened a ticket.
- **Wildfire overlay (US and Canada)** — active wildfire perimeters and
  fire locations from the National Interagency Fire Center (NIFC), and
  Canadian fire locations from Natural Resources Canada (CWFIS). A device
  inside a fire perimeter says so in its popup; optionally, so does a
  device within a set distance of a fire. See [Wildfires](WILDFIRES.md).
- **ISP outage check** *(proof of concept, off by default)* — answers
  "is my site's ISP down?". You list which internet providers serve
  which sites, or GeoView finds them on a Spectrum interface field
  (e.g. `ISP: Comcast (AS7922)` on the WAN interface) or from the first
  public hop of AppNeta paths; GeoView asks the IODA research project (Georgia Tech)
  every 15 minutes whether those networks have an outage, nationwide or
  in the site's state or province. An affected site gets a purple
  square on its marker (and on the cluster bubble it sits in), and its
  popup names the ISP, the region, since when and how far the network's
  signal fell. See
  [ISP Outages](ISP_OUTAGES.md) and, for the settings,
  [ISP outages](docs/BACKEND_CONFIGURATION.md#isp-outages-ispoutages--proof-of-concept).

### Single-click drill-down

- **Four-tab device popup** — *Site Info* (name, IP, location,
  power-grid status), *Weather* (live conditions at the site), *Metrics*
  (CPU, Memory and Availability over the dashboard's time window), *Alarms*
  (full active alarm list from DX NetOps Spectrum). All without leaving the map.
- **Deep-link straight to NetOps Triage View** — a topology icon next
  to the device name and an "Investigate in Triage View →" link inside
  the Alarms tab take operators one click from *"the map shows red"* to
  the full per-device drill-down in Performance Center.
- **Click-through from MPs and paths into PC** — AppNeta Monitoring
  Point names link straight to their PC inventory page, and Network
  Path titles link to the per-path detail view in PC. Operators jump
  from *"this path looks bad"* to the full drill-down without leaving
  the map.

### Visualize your SD-WAN, not just your devices

- **SD-WAN tunnel overlay** — every DX NetOps managed SD-WAN
  tunnel between branches drawn on the map as a line between the two
  device pins, **colored by jitter / latency / packet loss** so you can
  see at a glance where the WAN overlay is healthy and where it's
  hurting.
- **Sites legend** with per-device visibility toggles — show only the
  branches you're triaging, hide the rest of the mesh.

### Active synthetic measurements with AppNeta

- **AppNeta Monitoring Points** rendered as bullseye markers right
  alongside your managed devices, with the targets they probe (other
  MPs, ISPs, SaaS endpoints) drawn as globe icons.
- **Per-path lines** colored by jitter, latency, loss, and MOS — the
  same color language as the SD-WAN tunnels, so synthetic-path
  degradation and overlay degradation read the same way at a glance.
- **MP filter** in the legend for narrowing long path lists down to the
  ones you care about.
- **Path popup with PC metadata** — clicking a path line shows the
  geographic route (e.g. `"Miami, FL ↔ Seattle, WA"`), the date PC
  first saw the path, and the live latency / loss / jitter / MOS — both
  the AppNeta-measured metrics and PC's own path inventory in one place.

### Configuration compliance with NCM

- **Compliance tab in every device popup** — the device's current
  status from DX NetOps Network Configuration Manager (NCM): Compliant,
  Non-Compliant, Not Audited, Audit Error, Did Not Qualify, or Not in
  NCM. For a non-compliant device it lists the **failed policies** and
  when the device was audited.
- **Non-compliant devices stand out** — a red ring on the map marker,
  and a warning on the popup's Site Info tab that opens the Compliance
  tab.
- **"Non-Compliant Devices" filter** in the Network menu — narrows the
  device markers to the ones failing a policy. SD-WAN tunnels and
  AppNeta paths stay visible.
- **View in NCM** — each matched device links to its audit trail in
  the NCM web UI.

Read-only: GeoView never triggers audits or changes anything in NCM.
Devices are matched to NCM by host name, then IP address; when two NCM
devices share a name or IP, the device shows as Not in NCM rather than
guessing.

### Operator-friendly controls

- **Env / Network split layer control** — environmental overlays
  (weather, radar, power outages, wildfires) and network overlays (SD-WAN tunnels,
  AppNeta paths) toggle independently. You can stack just the layers
  relevant to the question you're asking.
- **Remembers the layers you picked** — tick Wind and SD-WAN Tunnels
  once, and they're still on after a page reload or a Portal
  auto-refresh. Administrators choose which layers everyone starts
  with, and a **Reset to defaults** button in each layer menu brings
  them back. See [Choosing which layers are on](#choosing-which-layers-are-on).
- **Filterable legends** — both the SD-WAN sites legend and the AppNeta
  MPs legend have a search box. Useful when you have hundreds of
  branches or paths and only care about a subset.
- **Plays nicely with NetOps group context** — drop the App View into
  any group-level dashboard and it scopes automatically to the devices
  in that group, respecting whatever group hierarchy your organization
  uses.

---

## Prerequisites

Only the first two are required. The rest switch on extra features —
GeoView runs without them and simply leaves those features out.

- A NetOps Portal admin account, to reach **Administration →
  Configuration Settings → App Deployment**
- SSH + sudo access to the NetOps Portal server — needed to allow
  GeoView's file types ([Install](#install)), run `setup.sh`
  ([Configure](#configure)), and make the one-time Portal CSP change
  via `SsoConfig`, see
  [Backend Configuration](docs/BACKEND_CONFIGURATION.md)
- *(Optional)* Access to a Spectrum instance + credentials, for device
  alarm severity coloring. If you don't have Spectrum, GeoView
  still renders devices from Performance Center — they just show as
  normal/green instead of colored by alarm severity.
- *(Optional)* An AppNeta tenant + API token, if you want the AppNeta
  Monitoring Points feature
- *(Optional)* DX NetOps Network Configuration Manager (NCM) 25.4 and an
  NCM account, if you want device configuration compliance. The NetOps
  Portal server must be able to reach NCM's web application (usually
  port 8880)
- *(Optional)* An **OpenWeatherMap API key**, for the Precipitation,
  Temperature, Wind and Clouds layers and the current-conditions
  Weather tab in device popups. It's free — see
  [Getting an OpenWeatherMap API key](#getting-an-openweathermap-api-key)
  below. Without one, those layers are hidden; Weather Radar still works,
  because RainViewer needs no key.
- **Internet access from your users' browsers** to the map and weather
  services — OpenStreetMap (the base map), RainViewer (radar), ODIN
  (power outages) and, if you add a key, OpenWeatherMap. The browser
  fetches these directly, not the Portal server, so a workstation
  firewall or web proxy that blocks them leaves those layers empty. The
  [connectivity check](tools/connectivity-check/README.md) below tests
  the same services from the Portal server.

### Getting an OpenWeatherMap API key

**What it is.** A short code (32 letters and digits) that identifies
your organization to OpenWeatherMap, the service behind the
Precipitation, Temperature, Wind and Clouds layers.

**Why you need your own.** Earlier releases shipped a shared key, so
every GeoView install drew on the same free allowance and could be
cut off when someone else used it up. From v1.1.6 GeoView ships with
no key; with your own, the allowance is yours alone.

**What the free plan allows.** At the time of writing, 60 calls a
minute and 1,000,000 a month, shared by everyone using your key. Each
weather map tile your users' browsers load, and each Weather tab
opened, counts as a call. GeoView keeps this low on purpose — it
waits until the map has zoomed to your devices before loading weather,
and asks for larger, fewer tiles — but several people panning around
with all four layers on can still hit the per-minute limit. If that
happens, OpenWeatherMap briefly refuses requests (HTTP 429) and some
tiles stay blank until the next minute. Check the current limits on
OpenWeatherMap's [pricing page](https://openweathermap.org/price).

**How to get one:**

1. Create a free account at
   [home.openweathermap.org/users/sign_up](https://home.openweathermap.org/users/sign_up).
   A shared team mailbox is a good choice, so the key isn't tied to one
   person.
2. Confirm your email address — OpenWeatherMap emails you a link.
3. Open **[API keys](https://home.openweathermap.org/api_keys)** (your
   account name → **My API keys**). A key named *Default* is already
   there; copy it. You can also create a new one named, say,
   `WeatherMap`.
4. Keep it for the **Configure** step: `setup.sh` asks you to paste it.

> **A new key can take a couple of hours to start working.** Until
> then OpenWeatherMap answers *401 Invalid API key* and the weather
> layers stay blank. That's normal — wait, then refresh the map.
>
> **The key isn't a secret like a password.** Users' browsers send it
> straight to OpenWeatherMap, so anyone using GeoView can see it in
> the browser's developer tools. The worst misuse is someone using up
> your free allowance; if that happens, delete the key on the API keys
> page and create a new one.

> **Check connectivity before you install (recommended).** Run the
> [connectivity check](tools/connectivity-check/README.md) on the NetOps
> Portal server. It confirms the server can reach each service you use
> (Spectrum, AppNeta, the Data Aggregator, NCM, and the map, weather,
> radar and outage services). If one can't be reached, it says why and
> what to fix: a firewall rule, a certificate or a proxy setting. It
> changes nothing on the server.

---

## Download

Go to **[this repository's latest release](https://github.com/DXNETOPS-FieldDev/WeatherMap/releases/latest)**
and download the `WeatherMap.zip` file attached to it — that link
always points at the newest release, so it's safe to bookmark.

> ⚠️ **Do not deploy this repository directly.** Cloning this repo or
> using GitHub's **Code → Download ZIP** gives you *source code* that
> has never been built — it will not run, and NetOps Portal won't even
> list it as an App View. Make sure what you're about to deploy is the
> pre-built **`WeatherMap.zip`** from the [Download](#download) section
> above, not a raw clone or source download.
>
> This guide covers downloading, installing, configuring, and running
> GeoView from that pre-built release. Building it from source
> yourself (only needed if you're modifying the app) is covered in the
> [Build Guide](docs/BUILD.md).

---

## Install

GeoView installs through the Portal's **App Deployment** page:
allow its file types once, upload the zip, check it landed.

You'll still need shell access to the Portal server — for Step 1, and
again in [Configure](#configure).

### Step 1 — Allow GeoView's file types *(one-time, per Portal)*

The upload page checks every file in the zip against an allowlist, and
rejects the whole archive — *"Apps that contain invalid files are not
allowed"* — without saying which file tripped it. GeoView ships
`.sh`, `.csv`, `.jsp`, and `.properties.example` files, so the
allowlist needs to cover them.

On the Portal server, open:

```
<PC_HOME>/PC/webapps/pc/WEB-INF/cfg/portal.console.properties
```

Find `appDeploymentExtensionWhitelist` and **append** `,sh,csv,example`
to the end of the existing line. If the property isn't there at all,
add this line as-is:

```properties
appDeploymentExtensionWhitelist=jpg,png,gif,svg,css,js,html,xhtml,properties,md,txt,xml,json,gitignore,jsp,zip,sh,csv,example
```

> **Append — don't replace.** This setting *is* the allowlist, so
> whatever you write becomes the complete list. Drop an extension
> that's already there and other apps stop uploading.
>
> **`.jsp` must be on the list.** GeoView's Spectrum, AppNeta, and
> Data Aggregator proxies are JSPs. Some Portal versions leave `.jsp`
> off by default as a security control, because JSPs execute on the
> server — so this is worth a conscious nod from whoever owns the
> Portal, not just a paste.

Restart the console service so the new list is read:

```bash
sudo systemctl restart caperfcenter_console
```

### Step 2 — Upload the zip

In the Portal: **Administration** → **Configuration Settings** →
**App Deployment** → select `WeatherMap.zip` → **Add**.

The app is live as soon as the upload finishes — no restart needed
here (the one in Step 1 is one-time).

> **Already running GeoView?** Stop and read
> [Upgrading an existing install](#upgrading-an-existing-install)
> before you upload — replacing an app deletes its backend
> configuration.

### Step 3 — Check it landed

On the Portal server:

```bash
ls <PC_HOME>/PC/webapps/pc/apps/user/WeatherMap/
```

Expect `index.html`, `appConfig.properties`, `setup.sh`, three
`*-proxy.jsp` files, three `*.properties.example` templates, and an
`assets/` folder.

> Don't `curl` the deployed URL as a health check. The Portal gates
> everything under `/pc/apps/` behind an authenticated session, so an
> unauthenticated `curl` returns **404** even when the deployment is
> perfectly fine — it does the same for the Portal's own bundled apps.
> The real check is loading the App View in a browser, which comes
> after [Configure](#configure).

GeoView can't reach any backend yet — continue to
[Configure](#configure).

### Upgrading an existing install

Uploading over an existing app **deletes its folder and re-extracts
it**. Everything not in the zip is removed, and everything that *is*
in the zip is overwritten. Two kinds of loss:

- **Deleted:** `spectrum-proxy.properties`, `appneta-proxy.properties`,
  `da-proxy.properties`, `ncm-proxy.properties` — your backend
  credentials. Releases never ship these, so the upload can't put them
  back.
- **Overwritten:** `runtime-config.json` — it ships in the zip, so any
  value you changed there reverts to the release default.
  `triageViewPageId` is the one people notice, because the
  "Investigate in Triage View" links quietly stop appearing. The NCM
  link URL (`ncm.uiBaseUrl`) resets the same way.

**1. Back up your credentials.**

```bash
cd <PC_HOME>/PC/webapps/pc/apps/user/WeatherMap
mkdir -p ~/weathermap-config-backup && chmod 700 ~/weathermap-config-backup
sudo cp -p *-proxy.properties ~/weathermap-config-backup/
```

`sudo` is required: these files are mode `600` and owned by the
account that runs Performance Center, so you can't read them as
yourself unless you *are* that account. `-p` keeps them `600` in the
backup rather than widening them.

**2. Back up `runtime-config.json` and note what you changed in it** —
most often your OpenWeatherMap key (`owmApiKey`), `triageViewPageId`,
the NCM link URL, and (from v1.1.6) the `defaultLayers` block that sets
which layers start on:

```bash
cp -p runtime-config.json ~/weathermap-config-backup/
grep -E 'owmApiKey|triageViewPageId|uiBaseUrl' runtime-config.json
grep -A 12 '"defaultLayers"' runtime-config.json
```

> **Upgrading from v1.1.5 or earlier?** Those releases shipped a shared
> OpenWeatherMap key; v1.1.6 ships none. If you never replaced the
> shared key, the Precipitation, Temperature, Wind and Clouds layers
> disappear after the upgrade until you add your own — see
> [Getting an OpenWeatherMap API key](#getting-an-openweathermap-api-key).
> Weather Radar keeps working, and is now the default weather layer.

Keeping a copy means you can compare it with the new release's file
afterwards (`diff ~/weathermap-config-backup/runtime-config.json
runtime-config.json`) instead of relying on memory.

**3. Upload with "Replace existing apps" ticked.** Without the tick
the upload is refused — which is harmless, since nothing is written
until the box is checked.

**4. Put your configuration back.** Simplest is to re-run the setup
script, which restores the credentials *and* re-prompts for your
OpenWeatherMap key and the Triage View page id in one pass:

```bash
cd <PC_HOME>/PC/webapps/pc/apps/user/WeatherMap
bash setup.sh
```

Or restore the credential files by hand and re-apply your
`runtime-config.json` values:

```bash
sudo cp -p ~/weathermap-config-backup/*-proxy.properties \
  <PC_HOME>/PC/webapps/pc/apps/user/WeatherMap/
```

> Re-apply `runtime-config.json` values individually — don't copy an
> old version of the whole file back. A newer release may add settings,
> and restoring the old file would silently drop them.

**5. Restart Performance Center** if the app had already served a
request before the upgrade — each proxy JSP caches its `.properties`
in memory for the life of the JVM:

```bash
sudo systemctl restart caperfcenter_console
```

**6. (Upgrading from v1.1.5 or earlier) Turn off Portal auto-refresh.**
From v1.1.6 GeoView keeps alarms, devices and their metrics current
by itself, so a NOC screen no longer needs the dashboard to reload.
Auto-refresh still works, but each reload re-zooms the map to fit all
devices and closes open popups. If GeoView is the only thing on the
dashboard, turn auto-refresh off, or set it to a long interval such as
once a day to pick up new releases.

Saved layer choices carry over: the first GeoView a browser opens
after the upgrade keeps that person's choices, and any other installs
(Thresholds, Beta) or groups' dashboards start from their defaults. See
[Choosing which layers are on](#choosing-which-layers-are-on).

---

## Configure

All environment-specific values live in files that ship inside
`WeatherMap.zip`. Edit these directly in the deployed folder —
**no rebuild required**. (Editing a `.properties` file after the app
has already run does require a Performance Center restart; see the
note under step 1.)

GeoView always pulls device inventory and metrics from Performance
Center's own OData API, with nothing to configure. Spectrum (alarm
severity), AppNeta (Monitoring Points), the AppNeta path → PC
deep-link, and NCM (configuration compliance) are optional add-ons,
configured below — GeoView runs
fine with none of them, just with fewer features.

The two steps below assume NetOps Portal does **not** sit behind a
reverse proxy — the common case. If it does, finish these steps
first, then see
[Reverse proxy configuration](docs/BACKEND_CONFIGURATION.md#reverse-proxy-configuration).

### 1. Run `setup.sh`

No Node/npm needed — this is a plain script included in the deployed
folder.

```bash
ssh <user>@<portal-host>
cd <PC_HOME>/PC/webapps/pc/apps/user/WeatherMap
bash setup.sh
```

> **Use `bash setup.sh`, not `./setup.sh`.** The App Deployment upload
> strips the executable bit, so `./setup.sh` fails with `Permission
> denied`.
>
> **Run it as the OS user that runs Performance Center** — the owner of
> the deployed folder, which the upload created. That user needs write
> access there, and the `.properties` files the script writes have to
> stay readable by the Portal's JVM. The script sets them to mode `600`
> and matches them to the folder's owner, since they hold your
> passwords and API tokens.

It walks through, in order:
- **Spectrum** (optional — say no if you don't have Spectrum)
- **AppNeta** (optional — say no if you're not using Monitoring Points)
- **Data Aggregator** (asked whenever you configure AppNeta — needed
  for AppNeta path titles to link into PC)
- **NCM** (optional — say no if you don't use Network Configuration
  Manager). It asks for two URLs, because they're often different:
  the NCM web app as reached **from the Portal server** (for example
  `https://ncm-host:8880/ncm-webapp/`), and the NCM web UI as reached
  **from users' browsers**, for the "View in NCM" links. Leave the
  second blank to hide those links.
- **OpenWeatherMap API key** (optional — press Enter to skip). Paste
  the key from
  [Getting an OpenWeatherMap API key](#getting-an-openweathermap-api-key).
  The script saves it in `runtime-config.json` and, if this server can
  reach the internet, checks that OpenWeatherMap accepts it. Skip it and
  the Precipitation, Temperature, Wind and Clouds layers stay hidden;
  re-run the script any time to add one.
- **Triage View page id** — find this by opening Triage View in your
  Portal and reading the page id out of the URL. Leave it blank to
  hide those links instead.

Safe to re-run later — it asks before overwriting a file you've
already configured.

> **If you change a `.properties` file after the app has already served
> one request, restart Performance Center.** Each proxy JSP reads its
> `.properties` file once per JVM lifetime and caches the values in
> memory, so later edits are ignored until the process restarts:
> ```bash
> sudo systemctl restart caperfcenter_console
> ```
> (Service name on a stock install; confirm with
> `systemctl list-units --type=service | grep -i caperfcenter`.) A
> first-time `setup.sh` run on a fresh deployment needs no restart —
> nothing has been cached yet.
>
> `runtime-config.json` is different: it's fetched by the browser on
> every page load, so those changes apply on a plain refresh.

### 2. Configure Portal CSP *(required)*

NetOps Portal's default Content-Security-Policy blocks the external
origins GeoView's weather, radar, and power-outage overlays need —
without this step, those features silently fail. Steps and the exact
value to paste are in
[Portal CSP requirements](docs/BACKEND_CONFIGURATION.md#portal-csp-requirements).

That's it — continue to [Run](#run).

*(Optional)* To change which map layers are switched on when people
first open GeoView — for example, to show SD-WAN tunnels by default
— see [Choosing which layers are on](#choosing-which-layers-are-on).

See [Reference: other files you can tweak](docs/BACKEND_CONFIGURATION.md#reference-other-files-you-can-tweak)
in Backend Configuration for `appConfig.properties` and
`runtime-config.json` details — including the `triageViewPageId`
value you must change before going live.

---

## Run

1. Open or create a **group-level dashboard** in NetOps Portal.
2. Edit it → **Add App View** → pick **NetOps GeoView** from the
   dropdown → save.
3. The map should auto-zoom to fit your group's devices.

**Map too short, or want it full screen?** The panel's height is a
Portal setting: the panel's gear icon → **Edit...** → **Height**. To
change it for everyone (for example on a NOC screen), set **Apply
Changes** to **For All Tenant Users**. For a wall screen, the gear
icon's **Generate URL...** opens GeoView on a page of its own. See
*Sizing the App View panel* under
[Reference: other files you can tweak](docs/BACKEND_CONFIGURATION.md#reference-other-files-you-can-tweak).

**Smoke test before wiring up real credentials:** append `?debug=1` to
the App View's URL to render sample devices across the US without
hitting Spectrum, PC OData, or AppNeta at all. If you see a populated
map with `?debug=1` but a blank one without it, the deployment itself
is fine and the issue is in your backend configuration — see
[Backend Configuration](docs/BACKEND_CONFIGURATION.md).

---

## Choosing which layers are on

**What a layer is.** Everything GeoView draws on top of the base map
is a *layer* you can switch on or off: weather (precipitation,
temperature, wind, clouds, radar), power outages, your devices, SD-WAN
tunnels, AppNeta Monitoring Points, and the Non-Compliant Devices
filter. The checkboxes live in two menus at the top right of the map —
click the orange **Env** icon for environment layers, or the blue
**Network** icon for network layers.

**Why GeoView remembers them.** NetOps Portal reloads App Views on a
timer (auto-refresh), and operators reload pages all the time. Before
v1.1.6 every reload put the layers back to the same defaults, so
anyone who worked with, say, tunnels and radar had to re-tick them
over and over. Now the map comes back the way you left it.

### For operators: your choices are remembered

- **Tick or untick any layer** and GeoView saves that choice. The
  next time the map loads — after a refresh, an auto-refresh, or
  tomorrow — the same layers are on.
- **Choices are saved in your browser**, not on the server. That
  means they're personal (your settings don't change anyone else's
  map), and they stay on the computer and browser where you made them.
  A different browser, a different PC, or a private/incognito window
  starts from the administrator's defaults.
- **Each GeoView keeps its own choices.** If your Portal has more
  than one install (say GeoView and WeatherMap-Thresholds), or
  dashboards for different groups, each one remembers its layers
  separately. Two dashboards showing the same group from the same
  install share them.
- **To start over, click Reset to defaults** at the bottom of either
  layer menu. It forgets your saved choices for *all* layers in both
  menus and reloads GeoView with the defaults your administrator
  set. Only the GeoView panel reloads, not the whole dashboard.

### For administrators: set the defaults everyone starts with

The starting layers come from the `defaultLayers` block in
`runtime-config.json`, in the deployed WeatherMap folder on the Portal
server. Set a layer to `true` to have it on when someone opens
GeoView for the first time (or after they click Reset to defaults).
GeoView ships with Weather Radar, Power Outages, Wildfires and Devices
on. Power Outages and Wildfires also decide whether device popups warn about
them: untick one and its warnings leave the popups too. For example, to
also show SD-WAN tunnels by default:

```json
"defaultLayers": {
  "precipitation": false,
  "temperature": false,
  "wind": false,
  "clouds": false,
  "radar": true,
  "outages": true,
  "wildfires": true,
  "devices": true,
  "tunnels": true,
  "appneta": false,
  "ncmFilter": false,
  "ispOutages": true
}
```

Save the file and refresh the map — no rebuild, no restart. The
complete list of keys, the rules that apply, and how to check your
change are in
[Choosing which layers start on (`defaultLayers`)](docs/BACKEND_CONFIGURATION.md#choosing-which-layers-start-on-defaultlayers).

> **Why didn't my change show up?** An operator's own saved choices
> take priority over `defaultLayers` — that's what makes them
> "remembered". So if you've already clicked layers in your browser,
> you'll keep seeing your own selection. Click **Reset to defaults**,
> or open a private/incognito window, to see what a new user sees.

---

## Troubleshooting

See [Troubleshooting](docs/BACKEND_CONFIGURATION.md#troubleshooting)
in Backend Configuration.

If a layer stays empty or a backend reports an error, run the
[connectivity check](tools/connectivity-check/README.md) on the Portal
server. With an existing install it uses the saved settings, so it shows
straight away whether the server can still reach that service.

---

## Data Sources & Attributions

GeoView displays data from several third-party services. Some require
visible attribution as a condition of their free API terms; others are
credited as a courtesy.

| Source | Used for | Attribution |
|---|---|---|
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | Base map tiles | Required by OSM's tile usage policy. Shown in the map's attribution corner whenever the map is displayed. |
| [OpenWeatherMap](https://openweathermap.org/) | Precipitation / temperature / wind / clouds overlays, current-conditions popup — only when you add your own API key | Required by OWM's terms. Shown in the map's attribution corner while any weather overlay is active. |
| [RainViewer](https://www.rainviewer.com/) | Animated radar playback | Required under RainViewer's free API terms ("Weather data by RainViewer" with a link back to rainviewer.com). Shown in the map's attribution corner while the radar overlay is active. |
| [NIFC WFIGS](https://data-nifc.opendata.arcgis.com/) (National Interagency Fire Center) | Wildfire overlay | Courtesy credit; NIFC's terms are a warranty disclaimer only. Shown in the map's attribution corner while the overlay is active. |
| [CWFIS](https://cwfis.cfs.nrcan.gc.ca/) (Natural Resources Canada) | Wildfire overlay (Canada) | Required by the Open Government Licence – Canada: "contains information licensed under the Open Government Licence – Canada". Shown in the map's attribution corner while Canadian fires are on the map. |
| [ODIN](https://ornl.opendatasoft.com/) (DoE / Oak Ridge National Laboratory) | Power-grid outage overlay | Courtesy credit — no explicit attribution requirement was found in ODIN's published terms. |
| [IODA](https://ioda.inetintel.cc.gatech.edu/) (Internet Outage Detection and Analysis, Georgia Tech) | ISP outage check — only when `ispOutages` is enabled | IODA's data is "Copyright Georgia Tech Research Corporation, All Rights Reserved". Used here as a proof of concept; its terms must be cleared before this feature is offered to customers. The bundled US/Canada region boundaries are derived from IODA's region map. |

Software licenses for the open-source libraries GeoView is built on —
including two items flagged for legal review — are in
**[LICENSE.md](LICENSE.md)**.
