# Cameras — The Home Assistant Path

**What this is:** the Home Assistant route for the Cameras door. Home
Assistant on this VM is the hub that can manage many brands of device
through one API — and when it manages a device, it is the ONLY path to
that device. This file says what the door does today (Home Assistant
absent), what changes the day it appears, and what must never happen.

**Status today (Dec 3, 2026, verified):** Home Assistant is **not
installed** on this VM — `installed` false, service inactive, credentials
missing, `link_routing` false, `integrations` null. Pinned release:
Home Assistant 2026.11.1. The door works with Home Assistant absent and
lights up when it appears. Nothing below is installed, started, or set up
by this build.

**Source of truth for every step:** `~/docs/devices/home_link/integrations/home_assistant.md`
(last verified 2026-10-29 with Home Assistant Core 2026.10.4). That guide
is the procedure; this file is the Cameras door's view of it.

---

## 1. Install / setup is a SEPARATE step — Jacob's yes first

Installing or setting up Home Assistant is **not part of shipping this
door**, and no agent runs it on the strength of this build. It happens
only when Jacob agrees — either by asking for it or by picking an offer
to set it up. If he passed on an offer, do not raise it again unless he
brings up Home Assistant.

When he says yes, the parent runs the lifecycle with the
`home-assistant` command — never by hand:

```bash
/opt/muse/assets/home-assistant/home-assistant status    # read before acting, and again after any command
/opt/muse/assets/home-assistant/home-assistant install   # installs / repairs / upgrades to the pinned release, then starts it
/opt/muse/assets/home-assistant/home-assistant start     # starts it and keeps it running
/opt/muse/assets/home-assistant/home-assistant stop      # stops it and keeps it stopped
/opt/muse/assets/home-assistant/home-assistant setup     # onboards it and stores its access token
```

Rules from the guide that bind this path:

- **Do every lifecycle step with the `home-assistant` command.** Do not
  install packages, write unit files, or onboard with your own requests.
  Each command prints one JSON object; `"ok": false` comes with an `error`
  to report.
- Home Assistant runs as its own user and sees only `~/homeassistant`.
  Never run anything from `~/homeassistant` yourself (its `venv`, Python,
  `uv`, or `hass`) — the command runs them as Home Assistant's user.
  Files an integration needs go in `~/homeassistant/config`; it cannot
  read the rest of the home. Never write there with a file tool or a shell
  redirect: pipe the content into
  `/opt/muse/assets/home-assistant/home-assistant put-file config/<path>`,
  which writes it as Home Assistant's user.
- Install downloads from GitHub and PyPI can each wait for an approval —
  do not cap the install with a short timeout. Running it again is safe.
- On its first start Home Assistant downloads more packages and asks Jacob
  to let it reach PyPI (`pypi.org`, `files.pythonhosted.org`); tell him to
  expect those cards. If its downloads failed before he answered, it
  starts in recovery mode: once he has approved, if `recovery_mode` is
  true or `ready` stays false, run `stop` and then `start`.
- **Never delete, disable, or mask `home-assistant.service` or
  `home-assistant-ensure.timer`**, and never write a replacement. Muse
  provides them on every VM, including VMs without Home Assistant.
- If `install_interrupted` is true, run `start`; it finishes or undoes the
  interrupted change first. Then read `status` again.
- If `running` is true but `link_routing` is false, a newer routing module
  applies at the next start, and `start` alone does nothing on a running
  service: restart with `stop` then `start`, then read `status` again.
- If `running` is false although it was not stopped, read
  `journalctl -u home-assistant.service`, fix the cause, then run `start`.
  Report a failure you cannot fix instead of retrying.
- When `update_available` is true, tell Jacob, and run `install` only
  after he agrees: an upgrade migrates Home Assistant's database.
- `rollback` only with his agreement, after explaining it restores the
  database and settings from before the upgrade, so history, settings,
  and integrations changed since then are set aside.

### Setup — the token

When `ready` is true and `onboarded` is not, or `credentials` is not
`valid`, run `setup`. It creates the owner account with a generated
password, stores the password and a long-lived access token in
`~/homeassistant/config/muse_owner.json` (**mode 0600**), and resumes
from the stored password if it stopped partway.

**The token is read from that file inside the command that uses it, never
by printing it. Never show the password or token in chat, even when
asked.** If `setup` reports an owner without stored credentials, Home
Assistant was set up some other way; ask Jacob how he wants to sign in.

### Adding an integration

Integrations are added through config flows over HTTP on
`http://127.0.0.1:8123`, with the stored token as a bearer token:

| Action | Request |
|---|---|
| Start a flow | `POST /api/config/config_entries/flow` with `{"handler": "<domain>"}` |
| Answer a step | `POST /api/config/config_entries/flow/<flow_id>` with the fields of the returned `data_schema` |
| List entries | `GET /api/config/config_entries/entry` |

Pipe every flow reply into
`/opt/muse/assets/home-assistant/home-assistant step-text` in the same
`exec`, and read its output rather than the raw reply — the API leaves out
the words Home Assistant shows on each step; `step-text` adds them.

- When `instructions` asks for something done at the device (press a
  button, hold power, put it in pairing mode), tell Jacob exactly that and
  follow the order it gives. A step with no fields usually means such an
  action.
- **If a form asks for a password, API key, or pairing code, stop that
  flow.** Jacob has no Home Assistant screen to enter it on, and it must
  not pass through chat. Tell him that integration cannot be set up from
  Muse yet.
- Before reporting success, check that `status` lists the integration as
  `connected`.

### Reaching home devices through Home Assistant

While `status` reports `link_routing`, Home Assistant reaches private
home-network addresses through the Link. Its other connections leave the
VM as usual.

- **Add a device by the IPv4 address and port from a fresh Link
  discovery.** Home Assistant's own discovery (mDNS, SSDP, and other UDP
  or multicast protocols) does not cross the Link, and neither do
  integrations that need UDP.
- Home Assistant's first connection to a home-network address raises a
  Home Link approval that names Home Assistant and offers "Always allow on
  your home network" or Deny. Tell Jacob to expect it. Allowing lets Home
  Assistant reach any device on the home network through the Link, so
  later devices do not ask again; its internet requests still ask. Deny
  refuses only that connection: Home Assistant may ask again the next time
  it tries the device, and removing the integration stops it. Setup can
  fail while the approval waits; after Jacob answers, start the
  integration's config flow again.
- Before telling Jacob a device works, check that `status` lists its
  integration as `connected` and read one of its states.

### Removing Home Assistant

Only when Jacob asks to remove it: run `stop`, then move the whole
`~/homeassistant` directory to the trash and check that it succeeded; if
it did not, stop and report that. It holds the configuration, owner
account and token, and any database copies kept by upgrades (`previous/`)
and rollbacks (`replaced-*`). Tell him it can be restored for 30 days.

---

## 2. What the door does today (Home Assistant absent)

Today `hub.home_assistant` in `capri/home.json` reads:

```json
"hub": { "home_assistant": { "installed": false, "running": false, "ready": false, "link_routing": false, "integrations": null } }
```

The door renders that as part of the NO_LINK state: no hub, no devices,
no events. The door does **not** offer an install button and does **not**
file an install request on its own — install is Jacob's yes first
(section 1), and the offer to set it up lives in conversation, not in
this door's outbox. The discovery runbook still runs its step 0a
(Home Assistant status) on every discovery, so the day Home Assistant
appears, the agent notices before touching any device.

---

## 3. What `home.json` gains when Home Assistant appears

When `status` first reports `installed` true, `home.json` gains the hub
as it actually is — written from the `status` output, never guessed:

```json
"hub": {
  "home_assistant": {
    "installed": true,
    "running": true,
    "ready": true,
    "link_routing": true,
    "integrations": [
      { "domain": "<integration domain, e.g. the domain status reports>",
        "title": "<title status reports>",
        "connected": true }
    ]
  }
}
```

Field rules:

- `installed`, `running`, `ready`, `link_routing` are copied from the
  `status` fields of the same names. `false` stays `false` until `status`
  says otherwise — a running service that is not ready yet is `running`
  true, `ready` false, and the door says so.
- `integrations` is `null` while `status` cannot list what Home Assistant
  manages (stopped, still starting, not set up, or its token does not
  work) — `null` means "unknown", not "none". It becomes an array only
  when `status` lists entries, and each entry carries the `domain`,
  `title`, and `connected` state `status` reports. An integration whose
  `connected` is false is shown as not connected, never as working.
- No other hub fields are added. No token, password, or credential ever
  appears in `home.json` — the token lives only in
  `~/homeassistant/config/muse_owner.json` (mode 0600), read inside the
  command that uses it.

Devices Home Assistant manages gain entries in `devices` with
`"source": "home-assistant"`:

```json
{
  "id": "<entity id or integration entry id — the stable identifier Home Assistant reports>",
  "name": "<entity friendly name, or the integration title when there is no friendly name>",
  "manufacturer": "<manufacturer Home Assistant reports, or empty>",
  "model": "<model Home Assistant reports, or empty>",
  "type": "<type only when the entity domain supports it — e.g. camera — never inferred from vendor alone>",
  "source": "home-assistant",
  "services": ["<entity domains the integration provides, e.g. camera>"],
  "controls": [
    { "action": "<service, e.g. camera snapshot or the service the integration documents>",
      "label": "<plain-language label>",
      "kind": "<kind>",
      "state": "<state read back through Home Assistant>" }
  ]
}
```

The door renders an HA-managed device with its source line:
"via Home Assistant — read and controlled only through Home Assistant,
never directly". Its controls file requests exactly like discovery
devices; the agent executes them through Home Assistant's REST API (see
section 4), never through the Link proxy.

---

## 4. The rule that never bends: HA-managed devices go through HA only

Once a device is in Home Assistant, **read and control it only through
Home Assistant's API**, including to check that a change took effect. **Do
not contact the device directly through the Link**: the home-network
approval covers Home Assistant only, so a direct request raises its own
approval for that device.

Home Assistant's REST API, on `http://127.0.0.1:8123`, with the stored
token as a bearer token (read inside the command, never printed):

| Action | Request |
|---|---|
| List an integration's entities | `POST /api/template` with `{"template": "{{ integration_entities('<domain or entry title>') }}"}` |
| Read an entity | `GET /api/states/<entity_id>` |
| Change an entity | `POST /api/services/<entity domain>/<service>` with `{"entity_id": "<entity_id>"}`, where the entity domain is the part of `entity_id` before the dot (for example `switch/turn_on` for `switch.kitchen_plug`) |

After changing a device, **read its states back through Home Assistant
before saying the change took effect**, and apply the checks the device's
own guide asks for. If those states are not available, say the change is
unverified.

This rule is why the discovery runbook checks Home Assistant status
first (step 0a) on every run: the agent must know, before any Link
request, whether the device it is about to touch is already HA-managed.
A device that is HA-managed and a device that is not are two different
worlds, and the agent never crosses between them.
