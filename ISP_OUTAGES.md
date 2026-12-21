# ISP Outages — Feature Brief *(proof of concept)*

A layer in the NetOps WeatherMap that answers **"is my site's ISP down?"**. For each site whose internet
providers are known, WeatherMap asks a public outage service whether those providers have an outage, network-wide
or in the site's state or province, and says so in the device's popup and on its marker.

It needs no extra servers and no API key: the users' browsers ask the IODA research project directly. It is a
**proof of concept**, off until an administrator enables it. This brief is deliberately candid about what it
does **not** do.

---

## What the operator sees

1. **An "ISP Outages (N)" toggle** in the Env layer control, below Power Outages and Wildfires. It appears only
   once the feature is enabled, and is ticked by default. N is the number of distinct ISP outages affecting the
   devices on the map; it reads *(unavailable)* when IODA can't be reached. Unticked, WeatherMap shows **no ISP
   information at all** (no popup line, no hover line, no purple squares) and stops asking IODA. The choice is
   remembered per browser.
2. **In a device's popup** (Site Info tab), for every device with known ISPs, one of three things, so that "no
   data" never looks like "fine":
   > **ISP outage reported**
   > Comcast (AS7922) — Illinois
   > since 16:42 · signal down 62% · IODA: routing (BGP), active probing

   > **ISP:** Comcast (AS7922, WAN vni-0/0.0), AT&T (AS7018, WAN vni-0/1.0)
   > No outage reported (IODA, checked 09:14 PM)

   > **ISP:** Comcast (AS7922)
   > Outage data unavailable (IODA not reachable: …)

   Outages that ended in the last 24 hours are listed as *Recovered*. The region is the state or province
   ("Illinois"), the country ("United States"), or *network-wide*.
3. **A purple square** at the bottom-left of an affected device's marker, and on the cluster bubble it's in, so an
   outage is visible before anything is clicked. The hover text gains a line: *ISP outage: Comcast, AT&T*.
4. **AppNeta Monitoring Points** show the same ISP block in their bullseye popup (they are drawn by the AppNeta
   layer, not as device markers, so they get no purple square).

---

## Where a site's ISPs come from

ISPs are tied to **the device that carries them** — the edge router, or the AppNeta Monitoring Point. Other devices
at the same site (switches, access points, servers) show no ISP information. Three sources, which add up:

| Source | Set in `runtime-config.json` | Example | Shown as |
|---|---|---|---|
| **A list you write** | `ispOutages.sites` | `"CHI-*"` → Comcast (AS7922) + AT&T (AS7018) | *Comcast (AS7922)* |
| **A Spectrum field on the WAN interface** (or on the device) | `ispOutages.fromInterfaces.attribute`, e.g. `0x12c03` (User Asset Description) or `0x11f7e` (ifAlias) | the interface's field holds `ISP: Comcast (AS7922)` | *Comcast (AS7922, WAN vni-0/0.0)* |
| **AppNeta** — the first public network on each Monitoring Point's traceroutes, i.e. the ISP its traffic actually leaves through | `ispOutages.fromAppNeta: true` | | *Level 3 Parent (AS3549, AppNeta first hop)* |

A field without an AS number ("WAN – comcast circuit 81-552") is matched against a name list you supply
(`fromInterfaces.names`). Field names, the exact rules and the AppNeta request budget are in
[Backend Configuration](docs/BACKEND_CONFIGURATION.md#isp-outages-ispoutages--proof-of-concept).

On the lab Portal (2026-12-21): of 67 devices, the 4 SD-WAN routers whose WAN interfaces carry an ISP field showed
their two ISPs each, and no other device did; 7 of 12 AppNeta Monitoring Points got a first-hop ISP (the other 5
have no traceroute that reaches a public network).

---

## Where the outage data comes from

| Aspect | Value |
|---|---|
| Source | **IODA** — Internet Outage Detection and Analysis, Georgia Tech (`api.ioda.inetintel.cc.gatech.edu`) |
| How it sees outages | Three independent signals per network: routing (BGP), active probing, and a network telescope |
| Cost | **Free, no API key** |
| Terms | "Copyright Georgia Tech Research Corporation, All Rights Reserved". Used here for evaluation; **its terms must be cleared before this feature is offered to customers** |
| Coverage | Every network on the internet, network-wide. Regional outages (a network within a US state or Canadian province) are matched using boundaries bundled in the App View; elsewhere only network-wide outages are matched |
| Refresh | Every 15 minutes (`ispOutages.refreshIntervalMs`) |

### Which outages are shown

IODA flags far more than customer-visible outages: in **90 days of events for 20 large US providers, none was a
real provider-wide outage**. WeatherMap shows an event only if all three hold:

1. it is happening now;
2. the network's signal fell **at least 20%** below its own level before the event;
3. it isn't an IODA measurement glitch — one data source reporting five or more unrelated networks failing in the
   same minutes. On 18 October 2026 such a glitch cut Comcast's probing signal by 48%; this rule is what keeps it
   off the map. To see glitches even when a site lists only one or two providers, WeatherMap also asks about 20
   large US networks every time; they are never shown unless one of your sites uses them.

---

## What you're NOT getting (honest limitations)

1. **"Is the ISP down here", not "is my circuit down".** IODA reports a provider's outage across a state,
   province, country or the whole network. A single failed circuit, or an outage smaller than a region, does not
   show.
2. **Only networks going dark.** IODA sees networks that become unreachable or withdraw their routes. It does not
   see failures where the network stays reachable but a service breaks: AT&T's nationwide mobile outage of 22
   February 2024 did not appear in IODA at all.
3. **Edge devices only.** Only the router with the tagged WAN interface, or the Monitoring Point, shows the
   site's ISPs; the rest of the site's devices don't.
4. **AppNeta only where its traceroutes reach the internet.** A Monitoring Point whose paths all go to internal
   targets, or have no traceroute, adds nothing; a site with no Monitoring Point gets nothing from this source.
   The name shown is the network's own (*Level 3 Parent* for Lumen).
5. **The Spectrum field must be filled in.** WeatherMap reads it; it doesn't invent it. Interface models are
   tied to their router by Spectrum's `<device>_<interface>` naming, and the router's Spectrum name must match its
   name in the Portal.
6. **Regions: US and Canada only.** Elsewhere only network-wide outages are matched. A site within about 10 km
   of a state or province border can be put in the wrong region; set `region` for it in `sites`.
7. **No alarms.** It shows outages; it does not raise Spectrum alarms or correlate them with device or path
   alarms. (Raising an ISP alarm as the root cause of a path change is an idea from the team's review, not built.)
8. **Research data, no service guarantee.** If IODA is slow or down, the map works as usual and the popups say
   the data is unavailable.
9. **The browser must reach IODA.** Users' browsers call `https://api.ioda.inetintel.cc.gatech.edu`. The Portal's
   Content-Security-Policy must allow it in `connect-src` **before the feature is enabled** (see
   [Backend Configuration](docs/BACKEND_CONFIGURATION.md#origins-weathermap-needs)), and the network must allow it.
   It is the only outside host: the Spectrum and AppNeta sources go through the App View's own proxies on the
   Portal and need no CSP entry.

---

## Turning it off

Set `ispOutages.enabled` to `false` in `runtime-config.json`: the toggle disappears and nothing is fetched. To
turn off one source only, set `fromInterfaces.attribute` to `null`, `fromAppNeta` to `false`, or empty `sites`.
Each user can also untick *ISP Outages* in the Env menu.
