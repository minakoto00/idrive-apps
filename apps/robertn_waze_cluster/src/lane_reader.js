// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
/**
 * lane_reader - one field of BMW's navigation, read-only, for the HUD's
 * cards (turn_guide.js): currentLaneGuiding, the lanes, of Guidance for the
 * turn card and of ProjectedModeGuiding (where CarPlay and Android Auto
 * hand the car their lanes, per idrive7-apps' Redline) for the notes only;
 * ProjectedModeGuiding's waypoints and Guidance's finalDestinationInfo for
 * the arrival.
 *
 * A read waits for the service to be available, as the app's other field
 * reads do, and is given twice readMs. Three failures in a row leave the
 * field alone for LANES_WAIT_MS. Nothing is registered, set or written.
 *
 * Notes, for the drive log (turn_guide.js hands them to the render, which
 * keeps them in its log): each new value, as shown() gives it, cut to
 * NOTE_VALUE_MAX characters, at most one every noteEveryMs; the first
 * failure of a run and each pause; a source missing for good, once. A
 * lanes value holds lane arrows only, never a place or a street.
 */
'use strict';

const { monotonicMs } = require('./clock.js');
const { within } = require('./profile_sync.js');

const LANES_FAILS = 3;
const LANES_WAIT_MS = 10000;
const NOTE_VALUE_MAX = 300;

/* A value as one note's text: JSON, cut to NOTE_VALUE_MAX characters. */
function valueText(v) {
    let s;
    try {
        s = JSON.stringify(v);
    } catch (e) {
        s = `(not JSON: ${e && e.message})`;
    }
    s = s === undefined ? 'undefined' : s;
    return s.length > NOTE_VALUE_MAX ? `${s.slice(0, NOTE_VALUE_MAX)}…` : s;
}

/* A source that notes as label ("lanes guidance", "waypoints"): proxy() ->
 * Promise<proxy | null> (null: none, for good; refused: typed_proxy.js), field the field read,
 * note(text) the notes. options: readMs, lanesWaitMs, noteEveryMs, shown
 * (a value as noted). read() -> Promise<{ ok, value } | { ok: false, none:
 * true } | { ok: false, refused: true }>, never rejected, refused while the
 * head unit still refuses the proxy (not a failed read); missing(why) is for proxy()'s set-up to call
 * once. */
function fieldSource(label, field, proxy, note, options) {
    const o = options || {};
    const readMs = o.readMs;
    const waitMs = o.lanesWaitMs || LANES_WAIT_MS;
    const everyMs = o.noteEveryMs || 0;
    const shown = o.shown || ((v) => v);
    let fails = 0;
    let pausedUntil = 0;
    let lastText = null;
    let notedAt = -Infinity;

    const failed = (e) => {
        if (e && e.refused) {
            return { ok: false, refused: true };
        }
        fails++;
        if (fails === 1 && fails < LANES_FAILS) {
            note(`${label}: read failed (${e && e.message})`);
        }
        if (fails >= LANES_FAILS) {
            fails = 0;
            pausedUntil = monotonicMs() + waitMs;
            note(`${label}: failed ${LANES_FAILS} times in a row; not read for ${Number((waitMs / 1000).toFixed(1))} s`);
        }
        return { ok: false };
    };
    const read = () => {
        if (monotonicMs() < pausedUntil) {
            return Promise.resolve({ ok: false });
        }
        return Promise.resolve()
            .then(() => proxy())
            .then((p) => {
                if (!p) {
                    return { ok: false, none: true };
                }
                return within(Promise.resolve()
                    .then(() => p.waitUntilAvailable(readMs))
                    .then(() => p[field].getValue()), readMs * 2, `reading ${field}`)
                    .then((value) => {
                        fails = 0;
                        const text = valueText(shown(value));
                        if (text !== lastText && monotonicMs() - notedAt >= everyMs) {
                            lastText = text;
                            notedAt = monotonicMs();
                            note(`${label}: ${text}`);
                        }
                        return { ok: true, value };
                    });
            })
            .catch(failed);
    };
    const missing = (why) => note(`${label}: none (${why})`);
    return { read, missing };
}

module.exports = { fieldSource, valueText, LANES_FAILS, LANES_WAIT_MS, NOTE_VALUE_MAX };
