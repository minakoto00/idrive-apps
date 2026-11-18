// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
/**
 * eta_decode - the trip BMW's guidance reports as the arrival the render
 * draws on the HUD. Pure: no I/O, never throws on a value the car sends.
 *
 * In: { waypoints, finalDestinationInfo }: ProjectedModeGuiding.waypoints,
 * the DestinationInfo list of a phone's route (CarPlay, Android Auto), and
 * Guidance.finalDestinationInfo, the end of BMW's own route, taken when the
 * phone's gives nothing. A DestinationInfo is { travelTime (s), delayStatus
 * (GREEN / YELLOW / RED), estimatedArrivalTime { date { invalid }, time {
 * invalid, hour, minute } }, formattedDistance { distance, unit,
 * rawDistance }, isCheckeredFlag, ... }; 4294967295 is the car's no-value.
 *
 * Out: etaOf(values, nowMs, miles) -> { arrival, left, left_unit, dist,
 * dist_unit, traffic }, all strings, the render's {"cmd":"eta"} fields, or
 * null (no trip to show):
 *   arrival    "17:42", 24 hour, the hour unpadded: the car's arrival time,
 *              else nowMs plus the time left, by the head unit's clock
 *   left       the time left: "23" with left_unit "min" under an hour, else
 *              "1:05" with "hr"; both '' when the car gives none
 *   dist       the distance left as the car words it, in the system miles
 *              chooses (units.js), and dist_unit its unit: km, m, mi or ft
 *              (yards, which the render does not draw, worded again); both
 *              '' when the car gives none
 *   traffic    green, yellow or red by the car's delayStatus, else ''
 * A finished route the phone has not cleared (0 distance, no time left) is
 * none.
 *
 * decode(), finalOf() and pick() are ported from ETA Bar (idrive7-apps,
 * apps/aref_eta/eta/route.js), which reads these fields on a G22:
 *
 *   MIT License
 *   Copyright (c) 2026 cauliflowermossgrape
 *
 *   Permission is hereby granted, free of charge, to any person obtaining a
 *   copy of this software and associated documentation files (the
 *   "Software"), to deal in the Software without restriction, including
 *   without limitation the rights to use, copy, modify, merge, publish,
 *   distribute, sublicense, and/or sell copies of the Software, and to
 *   permit persons to whom the Software is furnished to do so, subject to
 *   the following conditions:
 *
 *   The above copyright notice and this permission notice shall be included
 *   in all copies or substantial portions of the Software.
 *
 *   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
 *   OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
 *   MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
 *   IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
 *   CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
 *   TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
 *   SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */
'use strict';

const { distOf } = require('./turn_decode.js');
const { toSystem, parse, word } = require('./units.js');

const NONE = 4294967295;
const TRAFFIC = { GREEN: 'green', YELLOW: 'yellow', RED: 'red' };

const num = (x) => (typeof x === 'number' && isFinite(x) ? x : (typeof x === 'string' && x.trim() !== '' && isFinite(Number(x)) ? Number(x) : null));
/* an enum as its name: a name, a number, or an object holding one */
const enumName = (v) => (v && typeof v === 'object' ? (v.name || v.value || Object.keys(v)[0]) : v);
const isObj = (v) => !!v && typeof v === 'object';
const pad = (n) => (n < 10 ? `0${n}` : String(n));

/* The destination among a list: the checkered flag (the final one), else the last. */
function finalOf(list) {
    if (!Array.isArray(list) || !list.length) {
        return null;
    }
    const flagged = list.filter((d) => d && d.isCheckeredFlag);
    return flagged.length ? flagged[flagged.length - 1] : list[list.length - 1];
}

/* A DestinationInfo as { arrival: { h, m } | null, travelSec | null,
 * traffic, dist: "12.4 mi" | '' }, or null when it says nothing (no time
 * and no distance) or the route is finished. */
function decode(d) {
    if (!isObj(d)) {
        return null;
    }
    const e = isObj(d.estimatedArrivalTime) ? d.estimatedArrivalTime : {};
    const t = isObj(e.time) ? e.time : {};
    const date = isObj(e.date) ? e.date : {};
    const h = num(t.hour !== undefined ? t.hour : t.hours);
    const m = num(t.minute !== undefined ? t.minute : t.minutes);
    const valid = (v, max) => v !== null && v === Math.floor(v) && v >= 0 && v < max;
    const travel = num(d.travelTime);
    const fd = isObj(d.formattedDistance) ? d.formattedDistance : {};
    const out = {
        arrival: valid(h, 24) && valid(m, 60) && !date.invalid && !t.invalid ? { h, m } : null,
        travelSec: travel !== null && travel !== NONE && travel > 0 && travel < 7 * 86400 ? travel : null,
        traffic: TRAFFIC[String(enumName(d.delayStatus) || '').toUpperCase()] || '',
        dist: distOf({ formattedDistance: Object.assign({}, fd, { unit: enumName(fd.unit) }) })
    };
    /* a finished route the phone has not cleared yet (0 ft, 0 s left): nothing to show */
    const left = parse(out.dist);
    if ((num(fd.rawDistance) === 0 || (left && left.metres === 0)) && !out.travelSec) {
        return null;
    }
    return out.arrival || out.travelSec || out.dist ? out : null;
}

/* The trip to show: the phone's route's end, else BMW's route's; null without one. */
function pick(values) {
    const v = isObj(values) ? values : {};
    return decode(finalOf(v.waypoints)) || decode(v.finalDestinationInfo);
}

function arrivalOf(r, nowMs) {
    if (r.arrival) {
        return `${r.arrival.h}:${pad(r.arrival.m)}`;
    }
    if (!r.travelSec) {
        return '';
    }
    const at = new Date(nowMs + r.travelSec * 1000);
    return `${at.getHours()}:${pad(at.getMinutes())}`;
}

function leftOf(sec) {
    if (!sec) {
        return { left: '', left_unit: '' };
    }
    const mins = Math.round(sec / 60);
    return mins < 60 ? { left: String(mins), left_unit: 'min' } : { left: `${Math.floor(mins / 60)}:${pad(mins % 60)}`, left_unit: 'hr' };
}

function distOfTrip(text, miles) {
    const said = toSystem(text, miles);
    const p = parse(said);
    if (!p) {
        return { dist: '', dist_unit: '' };
    }
    const drawn = p.unit === 'yd' ? word(p.metres, miles) : said;
    const i = drawn.lastIndexOf(' ');
    return { dist: drawn.slice(0, i), dist_unit: drawn.slice(i + 1) };
}

function etaOf(values, nowMs, miles) {
    const r = pick(values);
    if (!r) {
        return null;
    }
    return Object.assign({ arrival: arrivalOf(r, nowMs) }, leftOf(r.travelSec), distOfTrip(r.dist, miles), { traffic: r.traffic });
}

module.exports = { etaOf };
