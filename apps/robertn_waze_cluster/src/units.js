// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
/**
 * units - a distance in the car's words ("450 m", "0,5 mi", "1,480 ft": a
 * number, a space and m, km, mi, yd or ft, as turn_decode.js words it) in
 * the system Distances in miles chooses. Pure.
 *
 * toSystem(text, miles): miles true for imperial, false for metric, null or
 * undefined for none chosen (a render before the setting). A distance
 * already in that system, or with none chosen, stays in the car's words;
 * one in the other system is worded again:
 *   imperial  feet under 0.1 mi (by 10 ft under 100 ft, else by 50 ft),
 *             else miles, one decimal under 10 mi, whole from 10
 *   metric    metres under 1 km (by 10 m), else km, one decimal under
 *             10 km, whole from 10
 * Text that is not a number and one of those units stays as it is.
 *
 * parse(text) -> { metres, unit } or null; word(metres, miles) -> the
 * distance worded in that system as above.
 */
'use strict';

const METRES = { m: 1, km: 1000, mi: 1609.344, yd: 0.9144, ft: 0.3048 };
const IMPERIAL = ['mi', 'yd', 'ft'];

/* The number as the car writes it, NaN when it is none: a decimal comma or
 * point; thousands by a space, an apostrophe, the same mark again and
 * again, or one mark before three digits (not after a lone 0); with both
 * marks the last is the decimal one. */
function numberOf(text) {
    const s = text.replace(/[\s']/g, '');
    if (!/^\d[\d.,]*$/.test(s)) {
        return NaN;
    }
    const marks = s.replace(/\d/g, '');
    const last = marks.slice(-1);
    let n;
    if (!marks) {
        n = s;
    } else if (marks.length === 1) {
        n = /^[1-9]\d{0,2}[.,]\d{3}$/.test(s) ? s.replace(/[.,]/, '') : s.replace(/[.,]/, '.');
    } else if (marks.split('').every((m) => m === last)) {
        n = s.replace(/[.,]/g, '');
    } else {
        const i = s.lastIndexOf(last);
        n = `${s.slice(0, i).replace(/[.,]/g, '')}.${s.slice(i + 1)}`;
    }
    return /^\d+(\.\d+)?$/.test(n) ? Number(n) : NaN;
}

/* "450 m" as { metres: 450, unit: 'm' }; null when it is not a number and a unit. */
function parse(text) {
    const m = typeof text === 'string' ? /^(.+) (m|km|mi|yd|ft)$/.exec(text) : null;
    const n = m ? numberOf(m[1]) : NaN;
    return isNaN(n) ? null : { metres: n * METRES[m[2]], unit: m[2] };
}

/* One decimal under 10, whole from 10 (9.96 is 10). */
function tenths(v) {
    const t = Math.round(v * 10) / 10;
    return t < 10 ? t.toFixed(1) : String(Math.round(v));
}

function word(metres, miles) {
    if (miles) {
        const mi = metres / METRES.mi;
        if (mi >= 0.1) {
            return `${tenths(mi)} mi`;
        }
        const ft = metres / METRES.ft;
        const by10 = Math.round(ft / 10) * 10;
        return `${by10 < 100 ? by10 : Math.round(ft / 50) * 50} ft`;
    }
    const by10 = Math.round(metres / 10) * 10;
    return by10 < 1000 ? `${by10} m` : `${tenths(metres / 1000)} km`;
}

function toSystem(text, miles) {
    const said = typeof text === 'string' ? text : '';
    const p = miles === true || miles === false ? parse(said) : null;
    if (!p || (IMPERIAL.indexOf(p.unit) >= 0) === miles) {
        return said;
    }
    return word(p.metres, miles);
}

module.exports = { toSystem, parse, word };
