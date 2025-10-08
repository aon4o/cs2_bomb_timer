const path = require('path');
const fs = require('fs');

const LOG_FILE = path.join(__dirname, 'explosion_time.log');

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
