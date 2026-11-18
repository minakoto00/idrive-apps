// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
/**
 * Tests of src/eta_decode.js and src/units.js: the trip BMW's guidance
 * reports (ProjectedModeGuiding.waypoints for a phone's route,
 * Guidance.finalDestinationInfo for BMW's own) as the arrival the render
 * draws on the HUD, and a distance in the car's words in the chosen
 * system. The DestinationInfo values are the shape idrive7-apps' ETA Bar
 * reads on a G22 (apps/aref_eta/eta/route.js).
 * Run: node tools/test_eta_decode.js
 */
'use strict';

const assert = require('assert');
const { etaOf } = require('../src/eta_decode.js');
const { toSystem } = require('../src/units.js');

const NONE = 4294967295;
/* 17:20 local time: the head unit's clock */
const NOW = new Date(2026, 10, 18, 17, 20, 0).getTime();

/* A DestinationInfo as the car sends it; more replaces what differs. */
function dest(more) {
    return Object.assign({
        delayTime: 0, delayStatus: 'GREEN', travelTime: 1380,
        estimatedArrivalTime: { includedTimeOffset: true, date: { invalid: false, year: 2026, month: 11, day: 18 },
            time: { invalid: false, hour: 17, minute: 42, seconds: 0 } },
        formattedDistance: { distance: '14.2', unit: 'KM', rawDistance: 14200 },
        directionToDestination: 0, isCheckeredFlag: true, stopOverNumber: 0
    }, more);
}
const at = (hour, minute) => ({ includedTimeOffset: true, date: { invalid: false, year: 2026, month: 11, day: 18 },
    time: { invalid: false, hour, minute, seconds: 0 } });
const eta = (arrival, left, leftUnit, dist, distUnit, traffic) => ({ arrival, left, left_unit: leftUnit, dist, dist_unit: distUnit,
    traffic: traffic === undefined ? 'green' : traffic });

let passed = 0;
function check(name, fn) {
    fn();
    passed++;
    console.log(`ok   ${name}`);
}

/* ---- the arrival ---- */
check('a phone\'s route: the arrival the car gives, the minutes left, the distance as the car words it, the traffic', () => {
    assert.deepStrictEqual(etaOf({ waypoints: [dest()] }, NOW, false), eta('17:42', '23', 'min', '14.2', 'km'));
});

check('the checkered flag is the trip\'s end: a stopover before it, or after it in the list, is not', () => {
    const stop = dest({ isCheckeredFlag: false, travelTime: 300, formattedDistance: { distance: '3.1', unit: 'KM', rawDistance: 3100 },
        estimatedArrivalTime: at(17, 25) });
    assert.deepStrictEqual(etaOf({ waypoints: [stop, dest()] }, NOW, false), eta('17:42', '23', 'min', '14.2', 'km'));
    assert.deepStrictEqual(etaOf({ waypoints: [dest(), stop] }, NOW, false), eta('17:42', '23', 'min', '14.2', 'km'));
});

check('no checkered flag: the last destination of the list', () => {
    const first = dest({ isCheckeredFlag: false, travelTime: 300, estimatedArrivalTime: at(17, 25) });
    const last = dest({ isCheckeredFlag: false });
    assert.deepStrictEqual(etaOf({ waypoints: [first, last] }, NOW, false), eta('17:42', '23', 'min', '14.2', 'km'));
});

check('no phone route (no waypoints, an empty list, nothing usable in it): BMW\'s own route, finalDestinationInfo', () => {
    const bmw = dest({ travelTime: 600, estimatedArrivalTime: at(17, 30), formattedDistance: { distance: '6.5', unit: 'KM', rawDistance: 6500 } });
    const want = eta('17:30', '10', 'min', '6.5', 'km');
    assert.deepStrictEqual(etaOf({ finalDestinationInfo: bmw }, NOW, false), want);
    assert.deepStrictEqual(etaOf({ waypoints: [], finalDestinationInfo: bmw }, NOW, false), want);
    const empty = dest({ travelTime: NONE, estimatedArrivalTime: { date: { invalid: true }, time: { invalid: true } }, formattedDistance: {} });
    assert.deepStrictEqual(etaOf({ waypoints: [empty], finalDestinationInfo: bmw }, NOW, false), want);
    assert.deepStrictEqual(etaOf({ waypoints: [dest()], finalDestinationInfo: bmw }, NOW, false), eta('17:42', '23', 'min', '14.2', 'km'),
        'the phone\'s route first');
});

check('24 hour time, the hour unpadded, the minutes padded', () => {
    const arrival = (hour, minute) => etaOf({ waypoints: [dest({ estimatedArrivalTime: at(hour, minute) })] }, NOW, false).arrival;
    assert.strictEqual(arrival(7, 5), '7:05');
    assert.strictEqual(arrival(17, 42), '17:42');
    assert.strictEqual(arrival(0, 0), '0:00');
    assert.strictEqual(arrival(23, 59), '23:59');
});

check('the car\'s time named hours and minutes is taken too', () => {
    const named = { date: { invalid: false }, time: { invalid: false, hours: 8, minutes: 9 } };
    assert.strictEqual(etaOf({ waypoints: [dest({ estimatedArrivalTime: named })] }, NOW, false).arrival, '8:09');
});

check('no valid arrival time from the car (invalid, out of range, missing): now plus the time left', () => {
    const arrival = (e) => etaOf({ waypoints: [dest({ estimatedArrivalTime: e })] }, NOW, false).arrival;
    assert.strictEqual(arrival({ date: { invalid: true }, time: { hour: 17, minute: 42 } }), '17:43');
    assert.strictEqual(arrival({ date: { invalid: false }, time: { invalid: true, hour: 17, minute: 42 } }), '17:43');
    assert.strictEqual(arrival({ date: {}, time: { hour: 24, minute: 0 } }), '17:43');
    assert.strictEqual(arrival(undefined), '17:43');
    assert.strictEqual(etaOf({ waypoints: [dest({ estimatedArrivalTime: undefined, travelTime: 7 * 3600 })] }, NOW, false).arrival, '0:20',
        'past midnight');
});

check('the time left: minutes under an hour, hours and minutes from an hour', () => {
    const left = (s) => {
        const e = etaOf({ waypoints: [dest({ travelTime: s })] }, NOW, false);
        return [e.left, e.left_unit];
    };
    assert.deepStrictEqual(left(1380), ['23', 'min']);
    assert.deepStrictEqual(left(29), ['0', 'min'], 'rounded');
    assert.deepStrictEqual(left(3569), ['59', 'min']);
    assert.deepStrictEqual(left(3570), ['1:00', 'hr'], '59.5 min rounds to an hour');
    assert.deepStrictEqual(left(3900), ['1:05', 'hr']);
    assert.deepStrictEqual(left(12 * 3600 + 30 * 60), ['12:30', 'hr']);
});

check('no time left (4294967295, the car\'s no-value; 0; none): the arrival and the distance only', () => {
    [NONE, 0, undefined, 'soon', -5].forEach((s) => {
        assert.deepStrictEqual(etaOf({ waypoints: [dest({ travelTime: s })] }, NOW, false), eta('17:42', '', '', '14.2', 'km'), String(s));
    });
});

check('the traffic: GREEN, YELLOW and RED as the render\'s colours; anything else none', () => {
    const traffic = (s) => etaOf({ waypoints: [dest({ delayStatus: s })] }, NOW, false).traffic;
    assert.deepStrictEqual(['GREEN', 'YELLOW', 'RED', 'green', 'UNKNOWN', undefined, 3].map(traffic), ['green', 'yellow', 'red', 'green', '', '', '']);
    assert.strictEqual(traffic({ name: 'RED' }), 'red', 'an enum as an object');
});

check('the distance in the car\'s units, a half mile as a decimal, the unit by its number too', () => {
    const dist = (fd) => {
        const e = etaOf({ waypoints: [dest({ formattedDistance: fd })] }, NOW, true);
        return [e.dist, e.dist_unit];
    };
    assert.deepStrictEqual(dist({ distance: '8.8', unit: 'MILE_US', rawDistance: 14162 }), ['8.8', 'mi']);
    assert.deepStrictEqual(dist({ distance: '½', unit: 'MILE_UK', rawDistance: 805 }), ['0.5', 'mi']);
    assert.deepStrictEqual(dist({ distance: '900', unit: 'FEET', rawDistance: 274 }), ['900', 'ft']);
    assert.deepStrictEqual(dist({ distance: '12', unit: 3, rawDistance: 19312 }), ['12', 'mi']);
    assert.deepStrictEqual(dist({ distance: '12', unit: { name: 'MILE_US' }, rawDistance: 19312 }), ['12', 'mi']);
});

check('Distances in miles: the car\'s metric distance in miles, or feet under 0.1 mi; off: an imperial one in km or m', () => {
    const dist = (d, unit, miles) => {
        const e = etaOf({ waypoints: [dest({ formattedDistance: { distance: d, unit, rawDistance: 1 } })] }, NOW, miles);
        return [e.dist, e.dist_unit];
    };
    assert.deepStrictEqual(dist('14.2', 'KM', true), ['8.8', 'mi']);
    assert.deepStrictEqual(dist('450', 'METER', true), ['0.3', 'mi']);
    assert.deepStrictEqual(dist('120', 'METER', true), ['400', 'ft']);
    assert.deepStrictEqual(dist('8.8', 'MILE_US', false), ['14', 'km']);
    assert.deepStrictEqual(dist('0.3', 'MILE_US', false), ['480', 'm']);
    assert.deepStrictEqual(dist('14.2', 'KM', false), ['14.2', 'km'], 'the same system: the car\'s words');
});

check('yards, which the arrival does not draw: in miles, or feet under 0.1 mi; with miles off in metres', () => {
    const dist = (d, miles) => {
        const e = etaOf({ waypoints: [dest({ formattedDistance: { distance: d, unit: 'YARD', rawDistance: 1 } })] }, NOW, miles);
        return [e.dist, e.dist_unit];
    };
    assert.deepStrictEqual(dist('300', true), ['0.2', 'mi']);
    assert.deepStrictEqual(dist('150', true), ['450', 'ft']);
    assert.deepStrictEqual(dist('150', false), ['140', 'm']);
});

check('no distance (no unit, no number): the arrival and the time left only', () => {
    assert.deepStrictEqual(etaOf({ waypoints: [dest({ formattedDistance: { distance: '', unit: 'KM' } })] }, NOW, false), eta('17:42', '23', 'min', '', ''));
    assert.deepStrictEqual(etaOf({ waypoints: [dest({ formattedDistance: undefined })] }, NOW, false), eta('17:42', '23', 'min', '', ''));
});

check('a finished route the phone has not cleared (0 distance, no time left): none', () => {
    const done = dest({ travelTime: 0, formattedDistance: { distance: '0', unit: 'FEET', rawDistance: 0 } });
    assert.strictEqual(etaOf({ waypoints: [done] }, NOW, true), null);
    const zero = dest({ travelTime: NONE, formattedDistance: { distance: '0', unit: 'KM', rawDistance: 3 } });
    assert.strictEqual(etaOf({ waypoints: [zero] }, NOW, false), null);
    assert.ok(etaOf({ waypoints: [dest({ travelTime: 60, formattedDistance: { distance: '0', unit: 'KM', rawDistance: 0 } })] }, NOW, false),
        'time still left: shown');
});

check('nothing usable, and values that are not a trip: none, never a throw', () => {
    [undefined, null, {}, { waypoints: 'x' }, { waypoints: [null, 3] }, { finalDestinationInfo: 'x' }, { waypoints: {}, finalDestinationInfo: [] },
        { waypoints: [{}] }, { waypoints: [{ estimatedArrivalTime: 'x', formattedDistance: 'x', travelTime: NONE }] },
        { finalDestinationInfo: { estimatedArrivalTime: { time: null, date: null } } }]
        .forEach((v) => assert.strictEqual(etaOf(v, NOW, false), null, JSON.stringify(v)));
});

/* ---- units.js ---- */
check('units: the same system, or none chosen: the car\'s own words', () => {
    ['450 m', '1,2 km', '14.2 km'].forEach((d) => assert.strictEqual(toSystem(d, false), d));
    ['0,5 mi', '500 ft', '200 yd', '8.8 mi'].forEach((d) => assert.strictEqual(toSystem(d, true), d));
    ['450 m', '0.3 mi'].forEach((d) => {
        assert.strictEqual(toSystem(d, null), d);
        assert.strictEqual(toSystem(d, undefined), d);
    });
});

check('units: metric to imperial: miles, one decimal under 10 and whole from 10; feet under 0.1 mi, by 10 under 100 ft, else by 50', () => {
    assert.strictEqual(toSystem('450 m', true), '0.3 mi');
    assert.strictEqual(toSystem('14.2 km', true), '8.8 mi');
    assert.strictEqual(toSystem('96 km', true), '60 mi');
    assert.strictEqual(toSystem('16 km', true), '9.9 mi');
    assert.strictEqual(toSystem('16.03 km', true), '10 mi', '9.96 mi rounds to 10: whole');
    assert.strictEqual(toSystem('161 m', true), '0.1 mi');
    assert.strictEqual(toSystem('160 m', true), '500 ft');
    assert.strictEqual(toSystem('100 m', true), '350 ft');
    assert.strictEqual(toSystem('20 m', true), '70 ft');
    assert.strictEqual(toSystem('29 m', true), '100 ft', '95 ft: by 10, 100');
    assert.strictEqual(toSystem('0 m', true), '0 ft');
});

check('units: imperial to metric: km, one decimal under 10 and whole from 10; metres under 1 km, by 10', () => {
    assert.strictEqual(toSystem('0.3 mi', false), '480 m');
    assert.strictEqual(toSystem('0,5 mi', false), '800 m', 'a decimal comma');
    assert.strictEqual(toSystem('5 mi', false), '8.0 km');
    assert.strictEqual(toSystem('12 mi', false), '19 km');
    assert.strictEqual(toSystem('0.62 mi', false), '1.0 km', '998 m: 1.0 km');
    assert.strictEqual(toSystem('6.2 mi', false), '10 km', '9.98 km: whole');
    assert.strictEqual(toSystem('500 ft', false), '150 m');
    assert.strictEqual(toSystem('200 yd', false), '180 m');
});

check('units: every number turn_decode.js passes on: a decimal comma or point, thousands by comma, point, space or apostrophe', () => {
    assert.strictEqual(toSystem('1,480 ft', false), '450 m');
    assert.strictEqual(toSystem('1.480 ft', false), '450 m');
    assert.strictEqual(toSystem('1 480 ft', false), '450 m');
    assert.strictEqual(toSystem("1'480 ft", false), '450 m');
    assert.strictEqual(toSystem('1,500.5 ft', false), '460 m');
    assert.strictEqual(toSystem('1.500,5 ft', false), '460 m');
    assert.strictEqual(toSystem('0,250 mi', false), '400 m', 'a leading 0: a decimal');
    assert.strictEqual(toSystem('1,2 km', true), '0.7 mi');
    assert.strictEqual(toSystem('1,2 km', false), '1,2 km');
    assert.strictEqual(toSystem('2,5 km', true), '1.6 mi');
});

check('units: no distance, or one that is not a number and a unit: as it is', () => {
    ['', 'soon', '200 parsec', '12', 'km'].forEach((d) => assert.strictEqual(toSystem(d, true), d));
    assert.strictEqual(toSystem(undefined, true), '');
});

console.log(`${passed}/${passed} passed`);
