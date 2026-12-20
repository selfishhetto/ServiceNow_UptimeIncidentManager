/*
 * Scripted REST API: Uptime Events API  (API ID: uptime)
 * Resource: Receive Event   POST /event
 * Full path: /api/x_2367033_uptime_0/uptime/event
 * Application scope: x_2367033_uptime_0 (Uptime Incident Manager)
 */
(function process(/*RESTAPIRequest*/ request, /*RESTAPIResponse*/ response) {

    var SERVICE_TABLE = 'x_2367033_uptime_0_monitored_service';
    var CORRELATION_SOURCE = 'Uptime Incident Manager'; // marks incidents created by this app
    // Impact comes from service criticality; urgency is always High (1) because the service is down right now.
    // ServiceNow then calculates Priority from Impact + Urgency (Priority Data Lookup): high -> P1, medium -> P2, low -> P3.
    var IMPACT_BY_CRITICALITY = { high: '1', medium: '2', low: '3' };
    var URGENCY_WHEN_DOWN = '1';
    var OPEN_STATES = '1,2,3'; // New, In Progress, On Hold. "Resolved" (6) is NOT open.
    var STATE_RESOLVED = '6';

    // ---------- 1. Parse and validate the request ----------
    var body;
    try {
        body = request.body.data;
    } catch (e) {
        return new sn_ws_err.BadRequestError('Request body is missing or is not valid JSON.');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return new sn_ws_err.BadRequestError('Request body must be a JSON object: {"service": "...", "event": "down|up", "details": "..."}');
    }

    var serviceName = (typeof body.service === 'string') ? body.service.trim() : '';
    var eventType = (typeof body.event === 'string') ? body.event.trim().toLowerCase() : '';
    var details = (body.details === undefined || body.details === null) ? '' : body.details;

    if (!serviceName) {
        return new sn_ws_err.BadRequestError('Field "service" is required and must be a non-empty string.');
    }
    if (eventType !== 'down' && eventType !== 'up') {
        return new sn_ws_err.BadRequestError('Field "event" is required and must be "down" or "up".');
    }
    if (typeof details !== 'string') {
        return new sn_ws_err.BadRequestError('Field "details" must be a string.');
    }

    // ---------- 2. Find the monitored service ----------
    var svc = new GlideRecord(SERVICE_TABLE);
    svc.addQuery('name', serviceName);
    svc.setLimit(1);
    svc.query();
    if (!svc.next()) {
        return new sn_ws_err.NotFoundError('Unknown service: "' + serviceName + '".');
    }
    var correlationId = svc.getUniqueValue(); // incident.correlation_id = sys_id of the Monitored Service

    function setServiceStatus(newStatus) {
        if (svc.getValue('status') !== newStatus) {
            svc.setValue('status', newStatus);
            svc.update();
        }
    }

    function findOpenIncidents() {
        var gr = new GlideRecord('incident');
        gr.addQuery('correlation_id', correlationId);
        gr.addQuery('correlation_display', CORRELATION_SOURCE);
        gr.addQuery('state', 'IN', OPEN_STATES);
        gr.query();
        return gr;
    }

    function baseResult(action) {
        return {
            service: svc.getValue('name'),
            event: eventType,
            service_status: svc.getValue('status'),
            action: action
        };
    }

    // ---------- 3. Handle the event ----------
    if (eventType === 'down') {
        setServiceStatus('down');

        // Duplicate guard: one open incident per service.
        var existing = findOpenIncidents();
        if (existing.next()) {
            existing.setValue('work_notes', 'Repeated DOWN event received.' + (details ? ' Details: ' + details : ''));
            existing.update();
            var dup = baseResult('incident_already_open');
            dup.incident_number = existing.getValue('number');
            dup.priority = existing.getValue('priority');
            response.setStatus(200);
            return dup;
        }

        var inc = new GlideRecord('incident');
        inc.initialize();
        inc.setValue('short_description', 'Service DOWN: ' + svc.getValue('name'));
        inc.setValue('description', 'Monitoring reported that "' + svc.getValue('name') + '" (' + svc.getValue('url') + ') is down.' + (details ? ' Details: ' + details : ''));
        inc.setValue('impact', IMPACT_BY_CRITICALITY[svc.getValue('criticality')] || '2');
        inc.setValue('urgency', URGENCY_WHEN_DOWN);
        inc.setValue('correlation_id', correlationId);
        inc.setValue('correlation_display', CORRELATION_SOURCE);
        if (svc.getValue('owner')) {
            inc.setValue('caller_id', svc.getValue('owner'));
        }
        inc.setValue('work_notes', 'Created automatically by Uptime Incident Manager (DOWN event).');
        var incSysId = inc.insert();

        if (!incSysId) {
            response.setStatus(500);
            return { error: { message: 'Incident could not be created.' }, status: 'failure' };
        }

        var created = baseResult('incident_created');
        created.incident_number = inc.getValue('number');
        created.priority = inc.getValue('priority');
        response.setStatus(201);
        return created;
    }

    // eventType === 'up'
    setServiceStatus('up');

    var toResolve = findOpenIncidents();
    var resolvedNumbers = [];
    while (toResolve.next()) {
        toResolve.setValue('work_notes', 'Service recovered: UP event received from monitoring.' + (details ? ' Details: ' + details : ''));
        toResolve.setValue('state', STATE_RESOLVED);
        toResolve.setValue('close_code', 'Solved Remotely (Permanently)');
        toResolve.setValue('close_notes', 'Service is back up according to the monitoring system.');
        toResolve.update();
        resolvedNumbers.push(toResolve.getValue('number'));
    }

    var res = baseResult(resolvedNumbers.length ? 'incidents_resolved' : 'no_open_incident');
    res.resolved_incidents = resolvedNumbers;
    response.setStatus(200);
    return res;

})(request, response);
