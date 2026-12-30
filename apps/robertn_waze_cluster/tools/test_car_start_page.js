// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
'use strict';
/**
 * The app's page when the head unit starts the app by itself: the shipped
 * entry module against a small fake of the SDK, each case in a process of
 * its own. The package asks to be started with the car; its page is set up
 * with the screen there, late, or only when the tile is pressed; it never
 * opens itself over the driver's screen; it never exits.
 *
 *   node tools/test_car_start_page.js
 */
const assert = require('assert');
const { spawnSync } = require('child_process');
const EventEmitter = require('events');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { testDir, sleep, until, FakeRender } = require('./fakes.js');
const { RENDER_PATH, PATCH_PATH } = require('../src/waze_cluster_control.js');
const { LOGS_PATH } = require('../src/logs_control.js');

const APP = path.join(__dirname, '..');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(APP, 'mgu-app.json'), 'utf8'));
const PKG = path.join(APP, MANIFEST.tree);
const HMI = process.env.WOC_PAGE_HMI === 'ID8' ? 'ID8' : 'ID7';
const UI = JSON.parse(fs.readFileSync(path.join(PKG, 'rhmiData', 'uiDescriptions', HMI, 'uiDescription.json'), 'utf8'));
const APP_JSON = JSON.parse(fs.readFileSync(path.join(PKG, 'rhmiData', 'application.json'), 'utf8'));
const TILE = APP_JSON.application.entryPoints[0].uuid;

/* A screen with every component of the shipped description, counting what is bound and opened. */
function screen(o) {
    const byName = {};
    Object.keys(UI.containers).forEach((cid) => {
        const cont = UI.containers[cid];
        [[cid, cont]].concat(Object.keys(cont.components).map((id) => [id, cont.components[id]])).forEach(([id, desc]) => {
            const c = new EventEmitter();
            c.getId = () => Number(id);
            ['setValue', 'setProperty', 'setEnabled', 'setVisible', 'updateResources'].forEach((k) => { c[k] = () => Promise.resolve(); });
            byName[desc.name] = c;
            if (o.fails && o.fails[0] === desc.name) {
                /* the method fails the first time, after the rows before it are bound */
                const real = c[o.fails[1]];
                c[o.fails[1]] = (...a) => { c[o.fails[1]] = real; throw new Error('row not there yet'); };
            }
            if (desc.name === 'ST_OnlineApps_WazeClusterLogs') c.updateResources = ((real) => () => { rhmi.logsPage = true; return real(); })(c.updateResources);
        });
    });
    const rhmi = new EventEmitter();
    rhmi.opened = 0;
    rhmi.mapped = 0;
    rhmi.getByName = (name) => byName[name] || null;
    rhmi.ready = false;
    rhmi.early = 0;   /* opened before the tile is mapped to the page: the HMI opens nothing */
    rhmi.mapEntryState = () => {
        rhmi.mapped++;
        return o.mapFails && rhmi.mapped === 1 ? Promise.reject(new Error('not yet')) : sleep(o.mapMs || 0).then(() => { rhmi.ready = true; });
    };
    rhmi.openEntryState = () => {
        if (!rhmi.ready) { rhmi.early++; return Promise.reject(new Error('not mapped')); }
        rhmi.opened++;
        byName.ST_OnlineApps_WazeCluster.emit('visible', { visible: true }); return Promise.resolve(); };
    rhmi.openState = rhmi.flush = () => Promise.resolve();
    rhmi.getResourceBundle = () => ({ createResourceHandles: () => Promise.resolve(), destroyResourceHandles: () => Promise.resolve() });
    rhmi.binds = () => byName.wocEnable.listenerCount('action');
    rhmi.bindings = () => Object.keys(byName).concat('').reduce((all, name) => {
        const c = name ? byName[name] : rhmi;
        c.eventNames().forEach((ev) => { all[`${name} ${ev}`] = c.listenerCount(ev); });
        return all;
    }, {});
    return rhmi;
}

/* Starts the shipped entry module: { app, lines, screen }. o: reason, late
 * (no screen at the start), last (an entry point executed before), mapFails. */
async function start(o) {
    const lines = [];
    const log = {};
    ['error', 'warn', 'info', 'verbose', 'debug'].forEach((l) => { log[l] = (m) => lines.push(`${l}: ${m}`); });
    const rhmi = screen(o);
    let app = null;
    class OnlineApp extends EventEmitter {
        constructor() {
            super();
            app = this;
            this[HMI === 'ID8' ? 'packageJson' : '_packageJson'] = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8'));
            this.appDescription = APP_JSON;
            this.rhmiApplication = o.late ? null : rhmi;
            this.startReason = o.reason;
            this.initializedCalls = 0;
        }
        start() { if (o.startFails) return Promise.reject(new Error('no manager')); setImmediate(() => this.emit('initialized')); return Promise.resolve(); }
        getAppId() { return MANIFEST.id; }
        getEntryPoints() {
            return [{ getDescription: () => APP_JSON.application.entryPoints[0], init: () => Promise.resolve(), setAvailability: () => Promise.resolve() }];
        }
        getLastExecutedEntryPointUuid() { return o.last ? TILE : null; }
        initialized() { this.initializedCalls++; this._initialized = true; this._appStatusService = {}; return Promise.resolve(); }
        destroyBundles() { return Promise.resolve(); }
    }
    ['registerActive', 'registerInactive', 'registerHmiVisible', 'unregisterHmiVisible'].forEach((k) => { OnlineApp.prototype[k] = () => Promise.resolve(); });
    const fakes = { 'oap-sdk/src/core/OnlineApp.js': OnlineApp, 'oap-sdk/src/logging/logging': { getSDKLogger: () => log },
        'oap-sdk/src/someip/someipBuilders': { buildTypedProxy: () => Promise.reject(new Error('not yet')) } };
    const Module = require('module');
    const load = Module._load;
    Module._load = function (request, ...rest) { return fakes[request] || load.call(this, request, ...rest); };
    const entry = path.join(APP, MANIFEST.modules[0]);
    delete require.cache[entry];   /* a second start in one case */
    require(entry);
    if (o.pressEarly) { await until('setting up', () => rhmi.mapped === 1); app.emit('entryPointExecute', TILE); }
    if (!o.startFails) await until('initialized', () => app.initializedCalls === 1);
    return { app, lines, rhmi, has: (re) => lines.some((l) => re.test(l)) };
}

const ready = (s) => s.has(/page ready/) && s.has(/ENABLED/);
const CASES = {
    'the head unit starts it, the screen there: the page set up, not opened, though a tile was pressed before': async () => {
        const s = await start({ reason: 'AUTOSTART', last: true });
        await until('set up', () => ready(s));
        await sleep(100);
        assert.strictEqual(s.rhmi.opened, 0, 'nothing opens over the driver\'s screen');
        s.app.emit('entryPointExecute', TILE);
        await until('the tile opens it', () => s.rhmi.opened === 1);
    },
    'the tile starts it: the page opened, as before': async () => {
        const s = await start({ reason: 'ENTRY_POINT', last: true });
        await until('opened', () => s.rhmi.opened === 1);
        assert(ready(s));
    },
    'the tile pressed while the page is being set up: kept until it is, then opened, once, whatever started the app': async () => {
        for (const [reason, last] of [['AUTOSTART', false], ['AUTOSTART', true], ['ENTRY_POINT', true], ['UNKNOWN', false]]) {
            const s = await start({ reason, last, mapMs: 60, pressEarly: true });
            await until(`${reason}: opened`, () => s.rhmi.opened > 0);
            await sleep(80);
            assert.deepStrictEqual([s.rhmi.opened, s.rhmi.early, s.rhmi.binds()], [1, 0, 1], `${reason} ${last}`);
        }
    },
    'only a start by the head unit itself opens nothing: AUTOSTART and CONFIG_STATE; any other reason, also an unknown one, opens the page as before': async () => {
        for (const [reason, opens] of [['CONFIG_STATE', 0], ['AUTOSTART', 0], ['UNKNOWN', 1], [undefined, 1], ['LUM', 1], ['BOOKMARK', 1]]) {
            const s = await start({ reason, last: true });
            await until('set up', () => ready(s));
            await sleep(80);
            assert.strictEqual(s.rhmi.opened, opens, String(reason));
        }
    },
    'started by the tile, the screen or the tile\'s hand-over late: the page opened once it is set up': async () => {
        for (const o of [{ late: true }, { mapFails: true }]) {
            const s = await start(Object.assign({ reason: 'ENTRY_POINT', last: true }, o));
            s.app.rhmiApplication = s.rhmi;
            await until('opened', () => s.rhmi.opened > 0, 8000);
            await sleep(50);
            assert.deepStrictEqual([s.rhmi.opened, s.rhmi.early, s.rhmi.binds(), s.app.initializedCalls], [1, 0, 1, 1]);
        }
    },
    'the screen comes after the start: the page set up once, not opened; the tile opens it': async () => {
        const s = await start({ reason: 'AUTOSTART', late: true, last: true });
        await sleep(100);
        assert(!ready(s));
        s.app.rhmiApplication = s.rhmi;
        await until('set up', () => ready(s));
        assert.strictEqual(s.rhmi.opened, 0);
        s.app.emit('entryPointExecute', TILE);
        await until('the tile opens it', () => s.rhmi.opened === 1);
        await sleep(700);
        assert.deepStrictEqual([s.rhmi.binds(), s.app.initializedCalls], [1, 1], 'set up once');
    },
    'the tile pressed before the screen comes: the press kept, the page opened once it does': async () => {
        const s = await start({ reason: 'AUTOSTART', late: true });
        s.app.emit('entryPointExecute', TILE);
        s.app.emit('entryPointExecute', TILE);
        await sleep(50);
        s.app.rhmiApplication = s.rhmi;
        await until('opened', () => s.rhmi.opened > 0);
        await sleep(100);
        assert.deepStrictEqual([s.rhmi.opened, s.rhmi.binds()], [1, 1]);
    },
    'the wait for the screen over: a press of the tile still sets the page up and opens it': async () => {
        const s = await start({ reason: 'AUTOSTART', late: true });
        s.app._screen.until = 0;
        await sleep(600);
        s.app.rhmiApplication = s.rhmi;
        await sleep(700);
        assert(!ready(s), 'no longer looked for');
        s.app.emit('entryPointExecute', TILE);
        await until('opened', () => s.rhmi.opened === 1);
        assert(ready(s));
    },
    'the wait over, the tile pressed, the screen only after it: the page opened then': async () => {
        const s = await start({ reason: 'AUTOSTART', late: true });
        s.app._screen.until = 0;
        await sleep(600);
        s.app.emit('entryPointExecute', TILE);
        await sleep(50);
        s.app.rhmiApplication = s.rhmi;
        await until('opened', () => s.rhmi.opened === 1);
    },
    'the tile not handed over yet, the screen there or late: tried again at the press, nothing bound twice, initialized once': async () => {
        for (const late of [false, true]) {
            const s = await start({ reason: 'AUTOSTART', late, mapFails: true });
            s.app.rhmiApplication = s.rhmi;
            await until('failed once', () => s.has(/page not set up/));
            await sleep(20);
            s.app.emit('entryPointExecute', TILE);
            await until('opened', () => s.rhmi.opened === 1);
            assert.deepStrictEqual([s.rhmi.binds(), s.app.initializedCalls], [1, 1]);
        }
    },
    'the set-up fails part of the way: the next try binds the rest, each row once, and loads both pages': async () => {
        const whole = await start({ reason: 'AUTOSTART' });
        await until('set up', () => ready(whole));
        for (const fails of [['wocRestart', 'on'], ['wocLogsSave', 'on'], ['ST_OnlineApps_WazeCluster', 'updateResources'], ['ST_OnlineApps_WazeClusterLogs', 'updateResources']]) {
            const s = await start({ reason: 'AUTOSTART', fails });
            await until('failed once', () => s.has(/page not set up: row not there yet/));
            s.app.emit('entryPointExecute', TILE);
            await until('opened', () => s.rhmi.opened === 1);
            assert.deepStrictEqual(s.rhmi.bindings(), whole.rhmi.bindings(), fails.join(' '));
            assert(s.rhmi.logsPage && ready(s), fails.join(' '));
        }
    },
    'the tile not handed over yet, nothing pressed: the page set up by itself, not opened': async () => {
        const s = await start({ reason: 'AUTOSTART', mapFails: true });
        await until('failed once', () => s.has(/page not set up/));
        await until('set up', () => s.has(/ENABLED/), 8000);
        assert.strictEqual(s.rhmi.opened, 0);
    }
};
if (HMI === 'ID7') {
    CASES['the SDK\'s start fails: said in the render\'s log, the app stays'] = async () => {
        const render = new FakeRender(SOCKETS[RENDER_PATH]);
        await render.listen();
        const s = await start({ reason: 'AUTOSTART', startFails: true });
        await until('noted', () => render.received.some((m) => m.cmd === 'note' && m.text === 'the app\'s start failed'));
        assert(s.has(/^error: .*failed to start: no manager/));
        await render.close();
    };
    CASES['the start is noted for the render\'s log: why, how long after the head unit, and the screen'] = async () => {
        const render = new FakeRender(SOCKETS[RENDER_PATH]);
        await render.listen();
        const s = await start({ reason: 'AUTOSTART', late: true });
        const notes = () => render.received.filter((m) => m.cmd === 'note').map((m) => m.text);
        await until('noted', () => notes().length === 1);
        assert(/^start AUTOSTART, \d+ s after the head unit's, no screen yet$/.test(notes()[0]), notes()[0]);
        s.app.rhmiApplication = s.rhmi;
        await until('the screen noted', () => notes().length === 2);
        assert(/^the screen came \d+ s after the start$/.test(notes()[1]), notes()[1]);
        await render.close();
    };
}

const SOCKETS = {};
async function child(name) {
    const dir = testDir();
    [RENDER_PATH, PATCH_PATH, LOGS_PATH].forEach((p, i) => { SOCKETS[p] = `${dir}/${i}.sock`; });
    const connect = net.connect;
    net.connect = (p, ...rest) => connect.call(net, SOCKETS[p] || p, ...rest);
    const exit = process.exit.bind(process);
    process.exit = (code) => { console.log(`FAIL the app exited (${code})`); exit(1); };
    await CASES[name]().then(() => exit(0), (e) => { console.log(e && e.stack); exit(1); });
}

function main() {
    const pkg = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8'));
    assert.strictEqual(pkg.mguAppStartType, 'autostart', 'package.json: the head unit starts the app with the car');
    console.log('ok   the package asks to be started with the car');
    let failed = 0;
    Object.keys(CASES).forEach((name) => {
        const r = spawnSync(process.execPath, [__filename, name], { encoding: 'utf8', timeout: 30000 });
        failed += r.status === 0 ? 0 : 1;
        console.log(r.status === 0 ? `ok   ${name}` : `FAIL ${name}\n${r.stdout}${r.stderr}`);
    });
    process.exit(failed ? 1 : 0);
}

if (process.argv[2]) child(process.argv[2]);
else main();
