// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
/**
 * turn_guide - the next turn of the route and the trip's arrival, for the
 * HUD's turn card and arrival. Runs from the app's start, page shown or not.
 *
 * The reader asks BMW's navigation, read-only, what it lists as the next
 * manoeuvre: GuidanceEventList's queryContent (the turns CarPlay and
 * Android Auto hand the car for the phone's route, and BMW's own
 * navigation's), and the lanes beside it from Guidance's
 * currentLaneGuiding; turn_decode.js makes the card of them. Nothing is
 * registered, set or written. The call goes through the SDK's typed proxy
 * the way PR #94's app found it taken on a car (the proxy's raw SOME/IP
 * proxy, callMethod), else through the typed method. A head unit with no
 * such list, or no way to call it, has no turn card, for good. A call that
 * fails is a failed read. Lanes are read as the app's other fields are
 * (lane_reader.js); a lane read that fails keeps the same turn's last lanes
 * for LANES_HOLD_MS, and three in a row leave them alone for a while.
 * ProjectedModeGuiding's lanes are read for the notes only, so a turn's
 * read never waits for them.
 *
 * The trip's reader reads the end of the phone's route,
 * ProjectedModeGuiding's waypoints, and when that holds no trip the end of
 * BMW's own route, Guidance's finalDestinationInfo, as the lanes are read;
 * eta_decode.js (ported from idrive7-apps' ETA Bar) words the arrival. A
 * trip read the same for STALE_MS (90 s) is told as none, as no route is,
 * and told again once its value changes: turning the car off does not
 * always end the route, the values just stop (ETA Bar found it on a car). A
 * head unit with neither field has no arrival, for good.
 *
 * The readers keep notes for the drive log (takeNotes()): each new lanes
 * value of both sources, failed lane reads, and each change of the card's
 * arrow or lanes, never the street or its marks (its route shields and
 * exit number); the trip's values at most every
 * TRIP_NOTE_MS (the render logs 30 notes a minute), without where the
 * destination is. The sync logs them and tells them to the render,
 * {"cmd":"note","text":...}, which keeps them in its own log, the one Save
 * logs collects.
 *
 * TurnGuideSync feeds both parts (PARTS): the turn, {"cmd":"turn",...},
 * while Turn card on HUD is in use, and the arrival, {"cmd":"eta",...},
 * while Arrival on HUD is: the map on the HUD and the part's box ticked,
 * each on its own, and the HUD map showing. Every POLL_MS it reads each
 * part in use, tells a new value at once and one that lasts again every
 * RESEND_MS, since the render draws each for 5 s only, so the HUD never
 * shows what this no longer reads; none is told once, then read every
 * IDLE_MS. The distances go in the unit Distances in miles picks
 * (units.js), the car's own words on a render without it. Failed reads
 * tell nothing and are spaced out. It goes through the page's own render
 * connection while the page is open (it owns the render's control socket),
 * else through the app's background connection (render_link.js), opened
 * while a part may be in use and closed before the page opens
 * (pageOpening()). The socket changes hands with a pause, HANDOVER_MS: a
 * connection made in the same moment as the other's close can reach the
 * render first and be turned away as a second owner. With neither in use,
 * nothing is read or told and no connection kept until the page's status
 * says otherwise or recheck() (another driver profile's settings may be in
 * effect).
 */
'use strict';

const { within } = require('./profile_sync.js');
const { cardOf } = require('./turn_decode.js');
const { etaOf } = require('./eta_decode.js');
const { toSystem } = require('./units.js');
const { fieldSource, LANES_WAIT_MS, NOTE_VALUE_MAX } = require('./lane_reader.js');

const EVENTS_IFACE = 'de.bmw.infotainment.navigation.guiding.GuidanceEventList';
const LANES_IFACE = 'de.bmw.infotainment.navigation.guiding.Guidance';
const PHONE_LANES_IFACE = 'de.bmw.infotainment.navigation.projectedmodeguiding.ProjectedModeGuiding';
const INSTANCE = 'Main_Instance';
const METHOD = 'queryContent';
const LANES_FIELD = 'currentLaneGuiding';
const WAYPOINTS_FIELD = 'waypoints';
const FINAL_FIELD = 'finalDestinationInfo';

/* a turn is read this often while there is one, and told again this often */
const POLL_MS = 1000;
const RESEND_MS = 2000;
/* with no turn (no route) it is read this often */
const IDLE_MS = 3000;
/* a call waits this long for its answer */
const READ_MS = 900;
/* reads failing twice in a row wait this long, five times this long */
const FAIL_WAIT_MS = 2000;
const FAIL_LONG_WAIT_MS = 30000;
/* a lane read that fails keeps the same turn's last lanes this long */
const LANES_HOLD_MS = 3000;
/* notes not yet taken are kept up to this many, the oldest dropped */
const NOTES_MAX = 50;
/* a trip's value changes every second: a note of it at most this often */
const TRIP_NOTE_MS = 30000;
/* a trip read the same this long is gone: a car turned off does not always
 * end the route, its values just stop (ETA Bar, on a car, Nov 12) */
const STALE_MS = 90000;
/* the pause between one connection to the render closing and the other being made */
const HANDOVER_MS = 300;
/* after pageOpening() the background connection waits this long for the page to open */
const PAGE_WAIT_MS = 2000;
/* a proxy that failed to start: set up again after this, then less often */
const SETUP_RETRY_MS = 10000;
const SETUP_RETRY_MAX_MS = 300000;

/* The request: one view from the car's position, six events: the
 * manoeuvres, lane guidings, keep-left/right and destinations (the one
 * idrive7-apps' Redline asks on cars, its navlog.js). */
function eventQuery() {
    return { viewConfigs: [{
        viewport: { startPoint: { anchorPoint: { standardReferencePoint: 'CCP' }, offsets: [] }, maxElementCount: 6, endPoints: [],
            includedTypes: ['INCLUDE_ACTIVE_MANEUVERS', 'INCLUDE_LANE_GUIDINGS', 'INCLUDE_ALONG_MAIN_ROAD', 'INCLUDE_DESTINATIONS'] },
        options: [], minimumUpdateIntervalMs: 1000, segmentItemRasterLength: 100
    }] };
}

/* How the proxy takes a call of METHOD: (params, ms) -> Promise, or null. */
function callOf(proxy) {
    const raw = proxy && proxy._someIpProxy;
    if (raw && typeof raw.callMethod === 'function') {
        return (params, ms) => raw.callMethod(METHOD, params, ms);
    }
    if (proxy && typeof proxy[METHOD] === 'function') {
        return (params) => proxy[METHOD](params);
    }
    return null;
}

/* A typed proxy set up when first asked for: get() -> Promise<proxy | null>,
 * null for good when the head unit has no such proxy or usable(proxy) says
 * no (missing(why) is then called once); rejected while it cannot be set
 * up, which is tried again after retryMs, then less often. */
function lazyProxy(someipBuilders, iface, usable, missing, o) {
    let retryMs = o.retryMs || SETUP_RETRY_MS;
    const retryMax = o.retryMaxMs || SETUP_RETRY_MAX_MS;
    let proxy = null;
    let none = false;
    let starting = null;
    let retryAt = 0;
    const noProxy = (why) => {
        none = true;
        missing(why);
        return null;
    };
    return () => {
        if (proxy || none) {
            return Promise.resolve(proxy);
        }
        if (starting) {
            return starting;
        }
        if (Date.now() < retryAt) {
            return Promise.reject(new Error(`${iface} proxy: set up again later`));
        }
        starting = within(Promise.resolve()
            .then(() => someipBuilders.buildTypedProxy(iface, INSTANCE))
            .then((p) => (usable(p) ? p.init().then(() => p) : noProxy('nothing to read it with')),
                (e) => noProxy(`no ${iface} proxy (${e && e.message})`)), o.setupMs, `${iface} proxy`)
            .then((p) => {
                starting = null;
                proxy = p;
                return p;
            }, (e) => {
                starting = null;
                retryAt = Date.now() + retryMs;
                retryMs = Math.min(retryMs * 2, retryMax);
                throw e;
            });
        return starting;
    };
}

/* The notes for the drive log: note(text) keeps one, takeNotes() -> the
 * ones since the last call. */
function noteBox() {
    let notes = [];
    const note = (text) => {
        notes = notes.concat([text]).slice(-NOTES_MAX);
    };
    const takeNotes = () => {
        const taken = notes;
        notes = [];
        return taken;
    };
    return { note, takeNotes };
}

/* The card as one note: its arrow, a roundabout's exit and angle, the
 * distance and the lanes, never the street or its marks. */
function cardNote(card, held) {
    if (!card) {
        return 'card: none';
    }
    const angle = card.angle ? `at ${card.angle}${card.side ? ` ${card.side}` : ''}` : '';
    const head = [card.arrow, card.exit ? `exit ${card.exit}` : '', angle, card.dist].filter((s) => s).join(' ');
    return `card: ${head}, ${card.lanes ? `lanes ${card.lanes}` : 'no lanes'}${held ? ' (held)' : ''}`;
}

/* A reader of the next turn: read() -> Promise<{ card } | { none: true }>,
 * card the turn card's fields (turn_decode.js) or null with no turn, none
 * only without the guidance list, for good; rejected when the read gives
 * nothing to go by. takeNotes() -> the notes since the last call.
 * options: readMs, retryMs, retryMaxMs, lanesWaitMs, lanesHoldMs. */
function turnReader(someipBuilders, log, options) {
    const o = options || {};
    const readMs = o.readMs || READ_MS;
    const holdMs = o.lanesHoldMs || LANES_HOLD_MS;
    const setup = { retryMs: o.retryMs, retryMaxMs: o.retryMaxMs, setupMs: readMs * 4 };
    const { note, takeNotes } = noteBox();
    const events = lazyProxy(someipBuilders, EVENTS_IFACE, (p) => !!callOf(p),
        (why) => log.warn(`turn card: ${why}; no turn card on this head unit`), setup);
    const lanesUsable = (p) => !!p && !!p[LANES_FIELD] && typeof p[LANES_FIELD].getValue === 'function';
    const laneOptions = { readMs, lanesWaitMs: o.lanesWaitMs };
    let guidanceProxy = null;
    let phoneProxy = null;
    const guidance = fieldSource('lanes guidance', LANES_FIELD, () => guidanceProxy(), note, laneOptions);
    const phone = fieldSource('lanes phone', LANES_FIELD, () => phoneProxy(), note, laneOptions);
    guidanceProxy = lazyProxy(someipBuilders, LANES_IFACE, lanesUsable, (why) => {
        log.info(`turn card: no lanes (${why}); turns are shown without them`);
        guidance.missing(why);
    }, setup);
    phoneProxy = lazyProxy(someipBuilders, PHONE_LANES_IFACE, lanesUsable, (why) => phone.missing(why), setup);

    /* the lanes last read, for the turn they came with: { key, value, at } */
    let held = null;
    let lastNote = null;
    /* the lanes for the turn: the ones read now, else the same turn's held
     * ones (a turn: its arrow, its exits and its street line) */
    const lanesFor = (bare, got) => {
        const key = bare ? [bare.arrow, bare.exit, bare.angle, bare.road, bare.marks].join('|') : '';
        if (got.ok) {
            held = { key, value: got.value, at: Date.now() };
            return { value: got.value, held: false };
        }
        if (held && held.key === key && Date.now() - held.at <= holdMs) {
            return { value: held.value, held: true };
        }
        return { value: undefined, held: false };
    };
    /* ProjectedModeGuiding's lanes are for the notes only: read beside the
     * turn but never waited for, and one read at a time */
    let phoneReading = false;
    const readPhone = () => {
        if (phoneReading) {
            return;
        }
        phoneReading = true;
        const done = () => {
            phoneReading = false;
        };
        phone.read().then(done, done);
    };
    const read = () => events().then((p) => {
        if (!p) {
            return { none: true };
        }
        readPhone();
        const call = callOf(p);
        const turn = within(Promise.resolve()
            .then(() => p.waitUntilAvailable(readMs))
            .then(() => call(eventQuery(), readMs)), readMs * 2, METHOD);
        return Promise.all([turn, guidance.read()]).then((r) => {
            const bare = cardOf(r[0], undefined);
            const lanes = lanesFor(bare, r[1]);
            const card = bare ? cardOf(r[0], lanes.value) : null;
            const text = cardNote(card, lanes.held && !!(card && card.lanes));
            /* a new note when the arrow, the exit, the angle or the lanes change, not the distance */
            const key = text.replace(/^card: (\S+)( exit \d+)?( at \d+(?: left| right)?)?[^,]*/, '$1$2$3');
            if (key !== lastNote) {
                lastNote = key;
                note(text);
            }
            return { card };
        });
    });
    return { read, takeNotes };
}

/* Keys of a trip's value that say where the destination is: left out of the notes. */
const PLACE = /position|coord|latitude|longitude|address|street|city|place|location|description|^text$|^name$/i;
const ENUM_NAME = /^[A-Z][A-Z0-9_]*$/;

/* A value without its places, for the notes: such a key dropped unless
 * its value is an enum's name. */
function placeless(v) {
    if (Array.isArray(v)) {
        return v.map(placeless);
    }
    if (!v || typeof v !== 'object') {
        return v;
    }
    const out = {};
    Object.keys(v).filter((k) => !PLACE.test(k) || (typeof v[k] === 'string' && ENUM_NAME.test(v[k])))
        .forEach((k) => { out[k] = placeless(v[k]); });
    return out;
}

/* A reader of the trip: read() -> Promise<{ trip } | { none: true }>, trip
 * { waypoints, finalDestinationInfo } as read (etaOf's values), BMW's
 * finalDestinationInfo read only when the phone's waypoints hold no trip;
 * none only with neither field on the head unit, for good; rejected when
 * the read that decides fails. takeNotes() -> the notes since the last
 * call. options: readMs, retryMs, retryMaxMs, lanesWaitMs, noteEveryMs. */
function etaReader(someipBuilders, log, options) {
    const o = options || {};
    const readMs = o.readMs || READ_MS;
    const setup = { retryMs: o.retryMs, retryMaxMs: o.retryMaxMs, setupMs: readMs * 4 };
    const { note, takeNotes } = noteBox();
    const fieldOptions = { readMs, lanesWaitMs: o.lanesWaitMs, noteEveryMs: o.noteEveryMs || TRIP_NOTE_MS, shown: placeless };
    const has = (field) => (p) => !!p && !!p[field] && typeof p[field].getValue === 'function';
    let phoneProxy = null;
    let guidanceProxy = null;
    const waypoints = fieldSource('waypoints', WAYPOINTS_FIELD, () => phoneProxy(), note, fieldOptions);
    const final = fieldSource('final destination', FINAL_FIELD, () => guidanceProxy(), note, fieldOptions);
    phoneProxy = lazyProxy(someipBuilders, PHONE_LANES_IFACE, has(WAYPOINTS_FIELD), (why) => waypoints.missing(why), setup);
    guidanceProxy = lazyProxy(someipBuilders, LANES_IFACE, has(FINAL_FIELD), (why) => final.missing(why), setup);
    let gone = false;
    const read = () => waypoints.read().then((w) => {
        if (!w.ok && !w.none) {
            throw new Error(`${WAYPOINTS_FIELD} not read`);
        }
        if (w.ok && etaOf({ waypoints: w.value }, 0, null)) {
            return { trip: { waypoints: w.value } };
        }
        return final.read().then((f) => {
            if (w.none && f.none) {
                if (!gone) {
                    gone = true;
                    log.warn(`arrival: no ${WAYPOINTS_FIELD} and no ${FINAL_FIELD}; no arrival on this head unit`);
                }
                return { none: true };
            }
            if (!f.ok && !f.none) {
                throw new Error(`${FINAL_FIELD} not read`);
            }
            return { trip: { waypoints: w.value, finalDestinationInfo: f.value } };
        });
    });
    return { read, takeNotes };
}

/* Distances in miles as the render says it: true, false, or null on a render without it. */
const milesOf = (status) => (status.hud_miles === 1 ? true : status.hud_miles === 0 ? false : null);

/* What the sync feeds, by name: the setting in the render's status that
 * turns it on, its command, the key of its reader's answer, how the log
 * names it and what it tells, the command's fields for none,
 * word(value, miles) -> the command's fields, null for none, and stales:
 * a value read the same for STALE_MS is none. */
const PARTS = {
    turn: { flag: 'hud_card', cmd: 'turn', key: 'card', label: 'turn card', thing: 'turn', empty: { arrow: '' },
        word: (card, miles) => card && Object.assign({}, card, { dist: toSystem(card.dist, miles) }) },
    eta: { flag: 'hud_eta', cmd: 'eta', key: 'trip', label: 'arrival', thing: 'trip', stales: true,
        empty: { arrival: '', left: '', left_unit: '', dist: '', dist_unit: '', traffic: '' },
        word: (trip, miles) => etaOf(trip, Date.now(), miles) }
};

class TurnGuideSync {
    /* options: control (the page's WazeClusterControl), link (the app's
     * RenderLink), log, reader (a turnReader), etaReader (an etaReader),
     * changed (called when available() changes), pollMs, idleMs,
     * resendMs, staleMs, failWaitMs, failLongWaitMs, handoverMs. */
    constructor(options) {
        const o = options || {};
        this._control = o.control || null;
        this._link = o.link;
        this._log = o.log || { info() {}, warn() {} };
        this._changed = o.changed || function () {};
        this._pollMs = o.pollMs || POLL_MS;
        this._idleMs = o.idleMs || IDLE_MS;
        this._resendMs = o.resendMs || RESEND_MS;
        this._staleMs = o.staleMs || STALE_MS;
        this._failWaitMs = o.failWaitMs || FAIL_WAIT_MS;
        this._failLongWaitMs = o.failLongWaitMs || FAIL_LONG_WAIT_MS;
        this._handoverMs = o.handoverMs || HANDOVER_MS;
        this._holdUntil = 0;       /* no background connection before this */
        this._pageWas = false;     /* the page was open at the last look */
        this._inUse = undefined;   /* a part in use, as last seen; undefined: not known */
        /* each part with a reader: none (the head unit has nothing to read
         * for it), on (its setting, as last seen), what was last told and
         * through which connection, no read before readAt, the value last
         * read and since when it is the same */
        const readers = { turn: o.reader, eta: o.etaReader };
        this._parts = Object.keys(PARTS).filter((name) => readers[name]).map((name) => Object.assign({ name, reader: readers[name],
            none: false, on: undefined, sent: null, sentAt: 0, readAt: 0, fails: 0, reading: false, telling: false, seen: null, seenAt: 0 },
            PARTS[name]));
        this._timer = null;
        this._stopped = true;
        this._onStatus = () => this.follow();
    }

    start() {
        if (this._stopped && this._parts.length && this._link) {
            this._stopped = false;
            this._link.on('status', this._onStatus);
            this._tick();
        }
    }

    stop() {
        this._stopped = true;
        clearTimeout(this._timer);
        this._timer = null;
        if (this._link) {
            this._link.removeListener('status', this._onStatus);
            this._link.close();
        }
    }

    /* False once the head unit is known to have nothing to read for the
     * part ('turn', 'eta'), or without its reader: its setting then does
     * nothing. */
    available(name) {
        const p = this._parts.find((q) => q.name === name);
        return !!p && !p.none;
    }

    /* The settings may have changed where the page's status does not show
     * it: whether a part is in use is looked at again. */
    recheck() {
        this._inUse = undefined;
        this.follow();
    }

    /* The page is about to connect to the render: the socket is its own.
     * True when the background connection was open: the page then connects
     * HANDOVER_MS later, once the render has seen this one close. */
    pageOpening() {
        const was = !!this._link && this._link.isOpen();
        if (this._link) {
            this._link.close();
        }
        this._parts.forEach((p) => {
            p.sent = null;
        });
        this._holdUntil = Date.now() + PAGE_WAIT_MS;
        return was;
    }

    /* The connections and whether a part is in use, looked at now (the
     * page's status or the background connection's changed); the reads keep
     * their own pace. */
    follow() {
        if (!this._stopped) {
            this._channel();
        }
    }

    _pageOpen() {
        const c = this._control;
        return !!c && typeof c.isOpen === 'function' && c.isOpen();
    }

    /* The connection to tell through, { send, name, miles, using }, using
     * the parts in use with the HUD map showing, or null: none with a
     * status yet, or no part in use. Opens and closes the background
     * connection as due. */
    _channel() {
        const c = this._control;
        const page = this._pageOpen();
        const live = this._parts.filter((p) => !p.none);
        let status = null;
        let send = null;
        if (this._pageWas && !page) {
            this._holdUntil = Date.now() + this._handoverMs;   /* the page just closed */
        }
        this._pageWas = page;
        if (page) {
            this._link.close();
            if (c.render.connected() && c.renderStatus) {
                status = c.renderStatus;
                send = (m) => c.render.send(m);
            }
        } else if (!live.length || this._inUse === false || Date.now() < this._holdUntil) {
            this._link.close();
        } else {
            this._link.open();
            if (this._link.connected()) {
                status = this._link.status;
                send = (m) => this._link.send(m);
            }
        }
        if (!status) {
            return null;
        }
        const on = (p) => status.hud === 1 && status[p.flag] === 1;
        const inUse = live.some(on);
        if (inUse !== this._inUse) {
            this._inUse = inUse;
            if (!inUse && !page) {
                this._link.close();
            }
        }
        live.filter((p) => on(p) !== p.on).forEach((p) => {
            p.on = on(p);
            p.sent = null;
        });
        const using = status.hud_state === 'showing' ? live.filter(on) : [];
        this._parts.filter((p) => using.indexOf(p) < 0).forEach((p) => this._said(p, false));
        return using.length ? { send, name: page ? 'page' : 'link', miles: milesOf(status), using } : null;
    }

    _said(p, telling) {
        if (telling !== p.telling) {
            p.telling = telling;
            this._log.info(`${p.label}: ${telling ? `${p.thing}s are told to the render`
                : `no ${p.thing}s told (the setting off, or the HUD map not showing)`}`);
        }
    }

    _tell(channel, p, fields) {
        const msg = Object.assign({ cmd: p.cmd }, fields || p.empty);
        const key = `${channel.name}:${JSON.stringify(msg)}`;
        const now = Date.now();
        if (key === p.sent && (!fields || now - p.sentAt < this._resendMs)) {
            return;
        }
        channel.send(msg);
        p.sent = key;
        p.sentAt = now;
        this._said(p, true);
    }

    /* The part's reader's notes: to the app's log, and to the render's log
     * through channel when there is one (the render's own rate limit
     * applies). */
    _notes(channel, p) {
        const notes = typeof p.reader.takeNotes === 'function' ? p.reader.takeNotes() : [];
        for (const text of notes) {
            this._log.info(`${p.label}: ${text}`);
            if (channel) {
                channel.send({ cmd: 'note', text });
            }
        }
    }

    _failed(p, err) {
        p.fails++;
        const wait = p.fails >= 5 ? this._failLongWaitMs : p.fails >= 2 ? this._failWaitMs : 0;
        p.readAt = Date.now() + wait;
        if (p.fails === 1 || p.fails === 2 || p.fails === 5) {
            this._log.info(`${p.label}: no ${p.thing} read (${err && err.message})${wait ? `; read again in ${Math.round(wait / 1000)} s` : ''}`);
        }
    }

    /* True when the part stales and its value has been read the same for staleMs. */
    _stale(p, value) {
        if (!p.stales) {
            return false;
        }
        const seen = JSON.stringify(value);
        if (seen !== p.seen) {
            p.seen = seen;
            p.seenAt = Date.now();
        }
        return Date.now() - p.seenAt >= this._staleMs;
    }

    _read(channel, p) {
        p.reading = true;
        return Promise.resolve().then(() => p.reader.read()).then((r) => {
            p.fails = 0;
            if (r && r.none) {
                p.none = true;
                if (this._parts.every((q) => q.none)) {
                    this._link.close();
                }
                this._changed();
                return;
            }
            /* the connection as it is now: the page may have opened meanwhile */
            const now = this._stopped ? null : this._channel();
            const value = r ? r[p.key] : null;
            const fields = this._stale(p, value) ? null : p.word(value, (now || channel).miles);
            p.readAt = Date.now() + (fields ? 0 : this._idleMs - this._pollMs);
            this._notes(now, p);
            if (now && now.name === channel.name && now.using.indexOf(p) >= 0) {
                this._tell(now, p, fields);
            }
        }, (e) => {
            this._notes(this._stopped ? null : this._channel(), p);
            this._failed(p, e);
        }).then(() => {
            p.reading = false;
        });
    }

    /* Each part in use that is due is read, each at its own pace: a slow
     * read of one never holds the other back. */
    _tick() {
        if (this._stopped) {
            return;
        }
        const channel = this._channel();
        if (channel) {
            channel.using.filter((p) => !p.reading && Date.now() >= p.readAt).forEach((p) => this._read(channel, p));
        }
        this._timer = setTimeout(() => this._tick(), this._pollMs);
    }
}

module.exports = { TurnGuideSync, turnReader, etaReader, eventQuery, EVENTS_IFACE, LANES_IFACE, PHONE_LANES_IFACE, INSTANCE, METHOD,
    LANES_FIELD, WAYPOINTS_FIELD, FINAL_FIELD, POLL_MS, RESEND_MS, IDLE_MS, HANDOVER_MS, LANES_WAIT_MS, LANES_HOLD_MS, NOTE_VALUE_MAX };
