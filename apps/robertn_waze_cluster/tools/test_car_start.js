// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
'use strict';
/**
 * The app started with the car, its page never opened: the parts that share
 * the app's one connection to the render (render_link.js), wired as the app
 * wires them, against a fake render with one owner and the fake patch
 * daemon. The driver's settings reach a render that is up late or busy; a
 * setting ticked where the app does not see it is found; the driver's
 * settings, the driving mode, the looks and the page never take the socket
 * from each other; the note of the start is told.
 *
 *   node tools/test_car_start.js
 */
const assert = require('assert');
const { ProfileSync } = require('../src/profile_sync.js');
const { RenderLink } = require('../src/render_link.js');
const { TurnGuideSync } = require('../src/turn_guide.js');
const { DriveModeSync } = require('../src/drive_mode.js');
const { WazeClusterControl } = require('../src/waze_cluster_control.js');
const { lazyProxy } = require('../src/typed_proxy.js');
const { testDir, sleep, until, FakeRender, FakePatch } = require('./fakes.js');

const dir = testDir();
const RSOCK = `${dir}/render.sock`;
const PSOCK = `${dir}/patch.sock`;
const POLL = 20;
const DRIVER = 'driverL';
const quiet = () => ({ info() {}, warn() {} });

let passed = 0;
async function check(name, fn) {
    await fn();
    passed++;
    console.log(`ok   ${name}`);
}

/* A driver's settings as patchd keeps them. */
const stored = (more) => Object.assign({ cluster: 0, hud: 1, hud_width_pct: 60, hud_offset_x: 0, hud_offset_y: 0, hud_keep_shown: 0,
    hud_hide_sport: 0, hud_card: 1, hud_card_pct: 100, hud_card_x: 0, hud_card_y: 0, hud_card_crop: 20, hud_eta: 0, hud_miles: 0 }, more);
const TURN = { arrow: 'left', dist: '100 m' };

async function main() {
    const render = new FakeRender(RSOCK);
    const patch = new FakePatch(PSOCK);
    await render.listen();
    await patch.listen();
    render.single = true;

    /* The render on the settings it read before patchd had the driver's: no card. */
    const before = async (more) => {
        await sleep(40);   /* a connection closed as it was made is still on its way to the render */
        await until('the connections of the test before closed', () => render._clients.size === 0);
        Object.assign(render, { refused: 0, cluster: 0, hud: 1, hudWidth: 60, hudX: 0, hudY: 0, hudKeep: 0, hudCard: 0, hudCardPct: 100, hudCardX: 0,
            hudCardY: 0, hudCardCrop: 20, hudEta: 0, hudMiles: 0, hudHideSport: 0, sport: 0, state: 'showing', hudState: 'showing', turn: null }, more);
        render.received.length = 0;
        render.connections = 0;
        patch.own = { [DRIVER]: stored() };
        patch.current = patch.active = null;
        patch.map = patch.shared;
    };
    /* The app's parts as the app wires them; mode the driving mode, busyMs the link's wait for another owner. */
    const app = (options) => {
        const o = options || {};
        const link = new RenderLink({ path: RSOCK, retryMs: 30, busyMs: o.busyMs || 60, reopenMs: 10 });
        const control = new WazeClusterControl({ renderPath: RSOCK, patchPath: PSOCK, retryMs: 30, log: quiet() });
        const profiles = new ProfileSync({ control, link, readProfile: () => Promise.resolve(o.driver ? o.driver() : DRIVER), patchPath: PSOCK, renderPath: RSOCK, pollMs: POLL,
            log: quiet() });
        const drive = new DriveModeSync({ control, link, log: quiet(), renderPath: RSOCK, pollMs: POLL, holdMs: 30,
            reader: { read: () => Promise.resolve(o.mode || 'COMFORT'), onChange() {} } });
        const turns = new TurnGuideSync(Object.assign({ control, link, log: quiet(), pollMs: 10, idleMs: 30, resendMs: 60, handoverMs: 40,
            reader: { read: () => Promise.resolve({ card: o.card === undefined ? TURN : o.card }) } }, o.turns));
        control.on('change', () => { drive.follow(); turns.follow(); });
        profiles.on('change', () => { drive.recheck(); turns.recheck(); });
        return { link, control, profiles, drive, turns,
            start() { profiles.start(); drive.start(); turns.start(); },
            stop() { profiles.stop(); drive.stop(); turns.stop(); control.close(); } };
    };

    await check('the link given up is not made again at once: by default 300 ms later, and then by itself', async () => {
        await before();
        const link = new RenderLink({ path: RSOCK });
        link.open();
        await until('connected', () => link.connected());
        const at = Date.now();
        link.close();
        link.open();
        await sleep(200);
        assert.deepStrictEqual([render.connections, link.connected()], [1, false], 'not yet');
        await until('again', () => link.connected());
        assert.ok(Date.now() - at >= 295, `after ${Date.now() - at} ms`);
        assert.strictEqual(render.refused, 0);
        link.close();
    });

    await check('the page opening just after the link closed is told so, and waits for the render to see it; later, or never connected, it need not', async () => {
        await before();
        const a = app({ turns: { handoverMs: 100 } });
        assert.strictEqual(a.turns.pageOpening(), false, 'never connected');
        a.link.yieldFor(1);
        await sleep(20);
        a.link.open();
        await until('connected', () => a.link.connected());
        a.link.close();
        assert.strictEqual(a.link.isOpen(), false);
        assert.strictEqual(a.turns.pageOpening(), true, 'closed a moment ago');
        await sleep(130);
        assert.strictEqual(a.turns.pageOpening(), false, 'closed long enough ago');
    });

    await check('what is posted: withdrawn by drop(), never told and no connection made for it; the rest still told, and not while the page has the socket', async () => {
        await before();
        await render.close();
        const link = new RenderLink({ path: RSOCK, retryMs: 20, reopenMs: 10 });
        const say = (text) => { let told = false; return () => (told ? [] : [((told = true), { cmd: 'note', text })]); };
        link.post('settings', say('dropped'));
        link.drop('settings');
        assert.strictEqual(link.isOpen(), false, 'nothing left to connect for');
        await render.listen();
        await sleep(80);
        assert.strictEqual(render.connections, 0);
        link.yieldFor(120);
        link.post('settings', say('dropped'));
        link.post('other', say('kept'));
        await sleep(60);
        assert.strictEqual(render.connections, 0, 'the page has the socket');
        link.drop('settings');
        await until('the rest told', () => render.received.length > 0);
        await until('closed after it', () => render._clients.size === 0);
        assert.deepStrictEqual(render.received.map((m) => m.text), ['kept']);
    });

    await check('a timer that comes a little early, as Node rounds them: what waits is still told once the page is done', async () => {
        await before();
        const link = new RenderLink({ path: RSOCK, retryMs: 20, reopenMs: 10 });
        const real = global.setTimeout;
        try {
            global.setTimeout = (fn, ms, ...rest) => real(fn, ms - 2, ...rest);
            link.yieldFor(60);
        } finally {
            global.setTimeout = real;
        }
        link.note('waited');
        await until('told', () => render.received.some((m) => m.text === 'waited'), 1000);
        await until('closed after it', () => render._clients.size === 0);
    });

    await check('the render up only after the app, on the settings before the driver\'s: they reach it, the turn card shows, nothing refused', async () => {
        await before();
        await render.close();
        const a = app({ mode: 'SPORT' });
        a.start();
        await until('patchd has the driver', () => a.profiles.profile === DRIVER);
        await sleep(100);
        await render.listen();
        await until('the card on', () => render.hudCard === 1);
        await until('the turn told', () => render.turn && render.turn.arrow === 'left');
        assert.strictEqual(render.refused, 0);
        a.stop();
    });

    await check('the app started again: patchd has the driver already and says nothing changed; the render, on other settings, is moved, once', async () => {
        await before();
        patch.current = patch.active = DRIVER;
        patch.map = patch.own[DRIVER];
        const a = app();
        a.profiles.start();
        await until('the card on', () => render.hudCard === 1);
        await until('its connection closed after it', () => render._clients.size === 0);
        const told = render.received.length;
        await sleep(POLL * 5);
        assert.strictEqual(render.received.length, told);
        a.stop();
    });

    await check('the render on the driver\'s settings already: told nothing', async () => {
        await before({ hudCard: 1 });
        const a = app();
        a.profiles.start();
        await until('looked at', () => render.connections === 1 && render._clients.size === 0);
        await sleep(60);
        assert.deepStrictEqual([render.received, render.connections], [[], 1]);
        a.stop();
    });

    await check('the render owned by another when the settings are due: kept, and sent once it is free', async () => {
        await before();
        const other = new RenderLink({ path: RSOCK, retryMs: 30 });
        other.open();
        await until('the other owns it', () => other.connected());
        const a = app();
        a.start();
        await until('refused', () => render.refused > 0);
        assert.strictEqual(render.hudCard, 0);
        other.close();
        await until('the card on, the turn told', () => render.hudCard === 1 && render.turn);
        a.stop();
    });

    await check('the page opened while the settings wait: it has the socket to itself and brings the stored settings; the waiting ones are dropped', async () => {
        await before();
        const other = new RenderLink({ path: RSOCK, retryMs: 30 });
        other.open();
        await until('the other owns it', () => other.connected());
        const a = app();
        a.start();
        await until('refused', () => render.refused > 0);
        a.turns.pageOpening();
        other.close();
        await until('free', () => render._clients.size === 0);
        render.refused = 0;
        a.control.open();
        a.profiles.load();
        await until('the page moved the render', () => a.control.renderStatus && render.hudCard === 1);
        const huds = render.count('hud');
        await sleep(150);
        assert.deepStrictEqual([render.refused, render.count('hud'), a.link.isOpen()], [0, huds, false]);
        a.control.close();
        await until('the background connection back', () => a.link.connected());
        await sleep(60);
        assert.strictEqual(render.count('hud'), huds, 'not sent after the page');
        a.stop();
    });

    await check('another driver while the first one\'s settings wait for the render: the first one\'s are never told', async () => {
        for (const answered of [true, false]) {
            await before();
            const other = new RenderLink({ path: RSOCK, retryMs: 30 });
            other.open();
            await until('the other owns it', () => other.connected());
            let driver = DRIVER;
            const a = app({ driver: () => driver });
            a.profiles.start();
            await until('refused, the settings waiting', () => render.refused > 0 && a.profiles.profile === DRIVER);
            patch.profileMute = !answered;
            driver = 'driverM';
            await until('the other driver read', () => a.profiles._confirmed === driver);
            if (answered) await until('and in effect', () => a.profiles.profile === driver);
            other.close();
            await sleep(200);
            assert.strictEqual(render.received.some((m) => m.hud_card === '1'), false, JSON.stringify(render.received));
            assert.strictEqual(render.hudCard, 0);
            a.stop();
            patch.profileMute = false;
        }
    });

    await check('the page opened and closed before patchd answers it: what waited from before the page is not told after it', async () => {
        await before();
        const other = new RenderLink({ path: RSOCK, retryMs: 30 });
        other.open();
        await until('the other owns it', () => other.connected());
        const a = app();
        a.profiles.start();
        await until('refused, the settings waiting', () => render.refused > 0 && a.profiles.profile === DRIVER);
        patch.profileMute = true;
        a.turns.pageOpening();
        a.control.open();
        a.profiles.load();
        a.link.yieldFor(20);
        a.control.close();
        other.close();
        await sleep(200);
        assert.deepStrictEqual(render.received, []);
        a.stop();
        patch.profileMute = false;
    });

    await check('the first answer with the page open: patchd\'s own "changed" goes to the page, so what the driver just asked for there stays', async () => {
        const asked = [];
        const control = { isOpen: () => true, writes: 0, showStored: (s, changed) => asked.push(changed) };
        const s = new ProfileSync({ control, link: new RenderLink({ path: RSOCK }), readProfile: () => Promise.resolve(DRIVER) });
        s._toRender(stored(), false, 0);
        control.writes = 1;
        s._toRender(stored(), false, 0);
        assert.deepStrictEqual(asked, [false], 'once, as not changed; not at all when the page wrote since');
    });

    await check('Sport mode chosen and left before the render is up: it is told no Sport mode', async () => {
        await before({ hudHideSport: 1 });
        await render.close();
        let mode = 'SPORT';
        const a = app({ driver: () => null });
        a.drive._reader.read = () => Promise.resolve(mode);
        a.drive.start();
        await until('Sport waits', () => a.link.isOpen() && a.drive.sport === true);
        mode = 'COMFORT';
        await until('Comfort read', () => a.drive.sport === false);
        await render.listen();
        await sleep(150);
        assert.strictEqual(render.received.some((m) => m.cmd === 'drive' && m.sport === '1'), false, JSON.stringify(render.received));
        a.drive.stop();
    });

    await check('the head unit\'s clock set while the app runs, back or forward: the connection comes back after the page, a refused proxy is not given up early', async () => {
        const real = Date.now;
        try {
            await before({ hudCard: 1 });
            const a = app();
            a.turns.start();
            await until('in use', () => render.turn);
            a.control.open();
            await until('the page has the render', () => a.control.renderStatus);
            a.control.close();
            Date.now = () => real() - 3600000;
            await until('the background connection back', () => a.link.connected(), 1000);
            a.stop();
            const get = lazyProxy({ buildTypedProxy: () => Promise.reject(new Error('not ready')) }, 'x', '1',
                { usable: () => true, missing() {}, setupMs: 100, retryMs: 1, retryMaxMs: 1 });
            await assert.rejects(get());
            Date.now = () => real() + 3600000;
            await sleep(10);
            await assert.rejects(get(), /not ready/);
        } finally {
            Date.now = real;
        }
    });

    await check('the card ticked where the app does not see it: found at the next look; the looks get rarer while it stays off, and are closed at once', async () => {
        await before();
        const a = app({ turns: { lookMs: 60, lookMaxMs: 240 } });
        a.turns.start();
        await sleep(700);
        const looks = render.connections;
        assert.ok(looks >= 3 && looks <= 5, `${looks} looks in 700 ms: at 0, 60, 180, 420, 660`);
        assert.strictEqual(render.turn, null);
        await until('no connection kept', () => render._clients.size === 0, 100);
        render.hudCard = 1;
        await until('the turn told', () => render.turn, 1000);
        assert.strictEqual(a.link.connected(), true, 'kept while in use');
        a.stop();
    });

    await check('the looks, the driver\'s settings and a Sport mode told again and again: no connection is ever refused', async () => {
        await before({ hudHideSport: 1 });
        patch.own = { [DRIVER]: stored({ hud_card: 0, hud_hide_sport: 1 }) };
        const a = app({ mode: 'SPORT', turns: { lookMs: 15, lookMaxMs: 15 } });
        a.drive._resendMs = 20;
        a.start();
        await until('Sport told', () => render.sport === 1);
        const drives = render.count('drive');
        for (let i = 0; i < 12; i++) {
            const pct = 60 + 5 * (i % 2);
            a.profiles._toRender(stored({ hud_card: 0, hud_hide_sport: 1, hud_width_pct: pct }), true, 0);
            await until(`the settings told (${i})`, () => render.hudWidth === pct);
        }
        await until('Sport told again and again', () => render.count('drive') > drives + 3);
        assert.strictEqual(render.refused, 0);
        a.stop();
    });

    await check('the page opened and closed at any moment of a look: the page is never refused and always gets the render\'s status', async () => {
        await before({ hudHideSport: 1 });
        patch.own = { [DRIVER]: stored({ hud_card: 0, hud_hide_sport: 1 }) };
        const a = app({ mode: 'SPORT', turns: { lookMs: 15, lookMaxMs: 15 } });
        a.drive._resendMs = 20;
        a.start();
        await until('Sport told', () => render.sport === 1);
        for (let i = 0; i < 15; i++) {
            await sleep(i * 3);
            /* as the app's _setVisible */
            if (a.turns.pageOpening()) await sleep(40);
            a.control.open();
            a.profiles.load();
            await until(`the page has the render (${i})`, () => a.control.renderStatus);
            await sleep(25);
            assert.strictEqual(render.refused, 0, `round ${i}: refused`);
            a.control.close();
        }
        a.stop();
    });

    await check('the note of the start: kept until there is a connection, told once', async () => {
        await before();
        await render.close();
        const a = app();
        a.link.note('start AUTOSTART, 92 s after the head unit\'s, screen yes');
        a.start();
        await sleep(60);
        await render.listen();
        const notes = () => render.received.filter((m) => m.cmd === 'note').map((m) => m.text);
        await until('told', () => notes().length === 1);
        await sleep(60);
        assert.deepStrictEqual(notes(), ['start AUTOSTART, 92 s after the head unit\'s, screen yes']);
        a.stop();
    });

    await render.close();
    await patch.close();
    console.log(`${passed}/${passed} passed`);
}

main().then(() => process.exit(0), (e) => {
    console.log(`FAIL ${e && e.stack}`);
    process.exit(1);
});
