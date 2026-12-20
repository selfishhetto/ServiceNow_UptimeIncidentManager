# Uptime Incident Manager

A ServiceNow scoped application (scope `x_2367033_uptime_0`) that turns website
down/up events from an external monitoring service into incidents.

## What it does

1. **Monitored Service** table (`x_2367033_uptime_0_monitored_service`):
   `name`, `url`, `owner` (reference to User), `criticality` (low/medium/high),
   `status` (up/down). Three test records: Company Website (high),
   Customer API (medium), Internal Wiki (low).
2. **Scripted REST API** "Uptime Events API" (API ID `uptime`),
   resource "Receive Event": `POST /api/x_2367033_uptime_0/uptime/event`.
   Body: `{"service":"...","event":"down"|"up","details":"..."}`.
   - `down`: service status -> down; creates an incident. If an open incident
     (New / In Progress / On Hold) already exists for this service, no duplicate
     is created: a work note is added and the existing incident is returned.
   - `up`: service status -> up; adds a work note and moves open incidents to
     Resolved (with close code and close notes).
   - Bad request -> `400` with a clear message; unknown service -> `404`.
3. **Priority** is not set directly. The script sets Impact from criticality
   (high=1, medium=2, low=3) and Urgency = 1, and ServiceNow calculates Priority
   from Impact + Urgency (Priority Data Lookup): high -> P1, medium -> P2, low -> P3.
4. **Flow** "Notify Owner On High Priority Uptime Incident" (Flow Designer, Active):
   trigger = Incident created where Correlation display is `Uptime Incident Manager`
   and Priority is 1 or 2. Actions: Look Up Record (Monitored Service by
   Correlation ID = service sys_id), then Send Email to the service owner.
5. **Dashboard** "Uptime Incident Manager Dashboard" (Platform Analytics) with two
   horizontal bar charts: "Open incidents by service" (grouped by short description,
   which contains the service name) and "Open incidents by priority". Both are
   filtered to Correlation display = Uptime Incident Manager and State in
   New / In Progress / On Hold.

How incidents are linked to services: `incident.correlation_id` = sys_id of the
Monitored Service, `incident.correlation_display` = `Uptime Incident Manager`.

## Screenshots

### Dashboard
![Dashboard](screenshots/dashboard.png)

### Flow
![Flow](screenshots/flow.png)

### Monitored Service table
![Table](screenshots/table.png)

## Example request (no real credentials)

```bash
curl -X POST "https://<instance>.service-now.com/api/x_2367033_uptime_0/uptime/event" \
  -u '<user>:<password>' \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json' \
  -d '{"service":"Company Website","event":"down","details":"HTTP 503"}'
```

## Test results (REST API Explorer, run on the PDI)

| # | Request body | Result |
|---|---|---|
| 1 | `{"service":"Company Website","event":"down","details":"HTTP 503"}` | 201, `incident_created`, INC0010001, priority 1 |
| 2 | same request again | 200, `incident_already_open`, INC0010001 (no duplicate) |
| 3 | `{"service":"Customer API","event":"down",...}` | 201, INC0010002, priority 2 |
| 4 | `{"service":"Internal Wiki","event":"down",...}` | 201, INC0010003, priority 3 |
| 5 | `{"service":"Company Website","event":"up",...}` | 200, `incidents_resolved`, INC0010001 -> Resolved |
| 6 | `{"service":"Company Website","event":"restart"}` | 400, `Field "event" is required and must be "down" or "up".` |
| 7 | `{"service":"Nonexistent Service","event":"down",...}` | 404, `Unknown service: "Nonexistent Service".` |
| 8 | malformed JSON | 400, `Request body is missing or is not valid JSON.` |

Flow check: the flow ran (state Complete) for INC0010001 (P1) and INC0010002 (P2),
and did not run for INC0010003 (P3). Two emails were created in `sys_email`
(recipient = service owner).

## Known limitations

- All three test services have the System Administrator as owner (the PDI has no
  other suitable users), and the email goes to that user's address.
- Emails are created with status `send-ready`; whether they leave the PDI depends
  on the instance's outbound SMTP configuration.
- The REST API uses the default ACL "Scripted REST External Default"
  (any authenticated user). For production, add a dedicated role.
- The dashboard groups by incident short description (`Service DOWN: <name>`)
  instead of a reference field.
- The first run of the API in scope auto-created cross-scope privilege records
  (access to `GlideRecord`/`RESTAPIRequest` on the incident table), all inside
  this application's scope.
