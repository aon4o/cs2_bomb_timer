const path = require('path');
const fs = require('fs');

const LOG_FILE = path.join(__dirname, 'explosion_time.log');
const EVENTS_LOG = path.join(__dirname, 'events_log.json');

// Simple detector utilities
function isBombPlanted(payload) {
    const addedBomb = payload?.added?.round?.bomb;
    const roundBomb = payload?.round?.bomb;
    // Consider planted when added.round.bomb indicates a change to 'planted' or true,
    // or when the current round.bomb state is 'planted'.
    return addedBomb === 'planted' || addedBomb === true || roundBomb === 'planted';
}

function isRoundEnd(payload) {
    return payload?.round?.phase === 'over';
}

function isBombExploded(payload) {
    return payload?.round?.bomb === 'exploded';
}

/**
 * Register application routes.
 * @param {import('express').Express} app
 * @param {{
 *  broadcast: (obj:any)=>void,
 *  bomb: { get: ()=> number|null, getMeta: ()=>{a1:number,b1:number}|null, set: (a1:number,b1:number)=>void, clear: ()=>void },
 * }} deps
 */
module.exports = function initRoutes(app, deps) {
    const {broadcast, bomb} = deps;

    app.get('/', (_req, res) => {
        res.sendFile(path.join(__dirname, 'public', 'index.html'));
    });

    // Endpoint: explosion stats with table and means
    app.get('/explosion-stats', (_req, res) => {
        let content = '';
        try {
            content = fs.readFileSync(LOG_FILE, 'utf8');
        } catch (e) {
            // If file doesn't exist or can't be read, show empty state
            content = '';
        }
        const lines = content.split(/\r?\n/);
        const entries = [];
        for (const line of lines) {
            if (!line || line.indexOf(' - ') === -1) continue;
            // Expected format: a1:b1 - a2:b2 - da db
            const parts = line.split(' - ');
            if (parts.length < 3) continue;
            const [a1b1, a2b2, diffs] = parts;
            const [a1Str, b1Str] = (a1b1 || '').split(':');
            const [a2Str, b2Str] = (a2b2 || '').split(':');
            const [daStr, dbStr] = (diffs || '').trim().split(/\s+/);
            const a1 = Number(a1Str);
            const b1 = Number(b1Str);
            const a2 = Number(a2Str);
            const b2 = Number(b2Str);
            const da = Number(daStr); // a2-a1 (game seconds)
            const db = Number(dbStr); // b2-b1 (ms)
            if ([a1, b1, a2, b2, da, db].some(n => !Number.isFinite(n))) continue;
            entries.push({a1, b1, a2, b2, da, db});
        }

        // Compute means
        let meanDA = 0;
        let meanDBms = 0;
        if (entries.length > 0) {
            const sumDA = entries.reduce((acc, e) => acc + e.da, 0);
            const sumDB = entries.reduce((acc, e) => acc + e.db, 0);
            meanDA = sumDA / entries.length;
            meanDBms = sumDB / entries.length;
        }
        const meanDBsec = meanDBms / 1000;

        function fmtMsToSeconds(ms) {
            // show seconds with milliseconds preserved (3 decimals)
            return (ms / 1000).toFixed(3);
        }

        const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Explosion Stats</title>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,Ubuntu,Cantarell,'Helvetica Neue',Arial,'Noto Sans','Apple Color Emoji','Segoe UI Emoji',sans-serif;background:#0f172a;color:#e5e7eb;margin:0;padding:20px}
.container{max-width:1000px;margin:0 auto}
.h1{font-size:24px;margin:0 0 12px 0}
.cards{display:flex;gap:12px;margin-bottom:16px;flex-wrap:wrap}
.card{background:#111827;border:1px solid #1f2937;border-radius:8px;padding:12px 14px;min-width:220px}
.card .label{font-size:12px;color:#9ca3af;margin-bottom:6px}
.card .value{font-size:18px;color:#f9fafb}
.table-wrap{overflow:auto;border:1px solid #1f2937;border-radius:8px}
.table{width:100%;border-collapse:collapse}
.table th,.table td{padding:8px 10px;border-bottom:1px solid #1f2937;text-align:left;white-space:nowrap}
.table th{background:#111827;color:#cbd5e1;position:sticky;top:0}
.table tr:nth-child(even){background:#0b1220}
.muted{color:#94a3b8}
.small{font-size:12px}
</style>
</head>
<body>
<div class="container">
<h1 class="h1">Explosion time log</h1>
<div class="cards">
  <div class="card">
    <div class="label">Mean of (a2 - a1) — game time</div>
    <div class="value">${entries.length ? meanDA.toFixed(3) : '—'} <span class="small muted">seconds</span></div>
  </div>
  <div class="card">
    <div class="label">Mean of (b2 - b1) — server time</div>
    <div class="value">${entries.length ? meanDBsec.toFixed(3) : '—'} <span class="small muted">seconds</span></div>
  </div>
</div>
<div class="table-wrap">
<table class="table">
<thead>
<tr>
  <th>a1 (game ts)</th>
  <th>b1 (server ms)</th>
  <th>a2 (game ts)</th>
  <th>b2 (server ms)</th>
  <th>a2-a1 (s)</th>
  <th>b2-b1 (s.ms)</th>
</tr>
</thead>
<tbody>
${entries.map(e => `<tr>
  <td>${e.a1}</td>
  <td>${e.b1}</td>
  <td>${e.a2}</td>
  <td>${e.b2}</td>
  <td>${e.da}</td>
  <td>${fmtMsToSeconds(e.db)}</td>
</tr>`).join('')}
${entries.length === 0 ? `<tr><td colspan="6" class="muted">No complete entries found in log.</td></tr>` : ''}
</tbody>
</table>
</div>
</div>
</body>
</html>`;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(html);
    });

    let warnedNoAuth = false;

    app.post('/events', (req, res) => {
        const payload = req.body || {};

        const expected = process.env.AUTH_TOKEN;
        if (expected) {
            const provided = payload?.auth?.token;
            if (!provided || provided !== expected) {
                return res.status(401).json({ok: false, error: 'unauthorized'});
            }
        } else if (!warnedNoAuth) {
            warnedNoAuth = true;
            console.warn('Warning: AUTH_TOKEN not set. /events endpoint is NOT authenticated.');
        }

        if (process.env.EVENT_LOG === 'true') {
            try {
                let existing = [];
                try {
                    const raw = fs.readFileSync(EVENTS_LOG, 'utf8');
                    if (raw && raw.trim().length > 0) {
                        const parsed = JSON.parse(raw);
                        if (Array.isArray(parsed)) existing = parsed;
                    }
                } catch (_e) {
                    // If file doesn't exist or JSON is invalid, start fresh
                    existing = [];
                }
                // Enrich with a server-side receipt timestamp for traceability
                const entry = {__receivedAt: new Date().toISOString(), ...payload};
                existing.push(entry);
                fs.writeFileSync(EVENTS_LOG, JSON.stringify(existing, null, 2));
            } catch (e) {
                console.error('Failed to log event to EVENTS_LOG:', e);
            }
        }

        try {
            // Handle bomb planted: start a new log entry and store meta
            if (isBombPlanted(payload)) {
                const a1 = Number(payload?.provider?.timestamp) || 0;
                const b1 = Date.now();

                // Start the log line without a newline; it will be completed on explosion
                fs.appendFileSync(LOG_FILE, `\n${a1}:${b1}`);

                bomb.set(a1, b1);
                broadcast({type: 'bomb_planted', at: b1});
            }

            // Handle round end: if bomb exploded, complete the last log line
            if (isRoundEnd(payload)) {
                const b2 = Date.now();
                broadcast({type: 'round_end', at: b2});

                if (isBombExploded(payload)) {
                    const meta = bomb.getMeta();
                    const a2 = Number(payload?.provider?.timestamp) || 0;
                    if (meta && typeof meta.a1 === 'number' && typeof meta.b1 === 'number') {
                        const a1 = meta.a1;
                        const b1 = meta.b1;
                        const part = ` - ${a2}:${b2} - ${a2 - a1} ${b2 - b1}`;
                        // complete the line with newline at the end
                        fs.appendFileSync(LOG_FILE, part);
                    }
                }

                bomb.clear();
            }
        } catch (e) {
            console.error('Detection/logging error:', e);
        }

        res.json({ok: true});
    });

    app.get('/health', (_req, res) => res.json({ok: true}));
};
