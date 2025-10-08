require('dotenv').config();
const express = require('express');
const http = require('http');
const path = require('path');

const initSockets = require('./sockets');
const initRoutes = require('./routes');

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 3000;

// Centralized bomb state with methods
// Stores last bomb plant metadata so we can complete the log on explosion
const bomb = {
    _data: null, // { a1: number, b1: number }
    // For backward-compat with sockets: return b1 (server ts) if present
    get() {
        return this._data ? this._data.b1 : null;
    },
    // Access full metadata
    getMeta() {
        return this._data;
    },
    // Set plant meta
    set(a1, b1) {
        this._data = { a1, b1 };
    },
    clear() {
        this._data = null;
    }
};

app.use(express.json({limit: '2mb'}));
app.use(express.static(path.join(__dirname, 'public')));

const broadcast = initSockets(server, bomb);

// Wire up routes
initRoutes(app, {
    broadcast,
    bomb: bomb,
});

server.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
});
