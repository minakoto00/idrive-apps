// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
/**
 * Tests of src/road_marks.js: the turn card's street line as the marks the
 * render draws before it (a motorway exit's box, route shields) and the
 * text left. The lines are the road line review's table: what BMW showed
 * from Apple Maps (CarPlay) and Google Maps (Android Auto) in Alaska,
 * Google's web directions, US forms made up, and other countries' roads
 * that stay text. Run: node tools/test_road_marks.js
 */
'use strict';

const assert = require('assert');
const { roadLine, marksField } = require('../src/road_marks.js');

let passed = 0;
function check(name, fn) {
    fn();
    passed++;
    console.log(`ok   ${name}`);
}

/* line -> [the marks as their field, the text left] */
function reads(table) {
    Object.keys(table).forEach((line) => {
        const r = roadLine(line);
        assert.deepStrictEqual([marksField(r.marks), r.text], table[line], line);
    });
}

check('the lines BMW showed on a drive: a route with its hyphen and a state\'s code is a shield, the text kept', () => {
    reads({
        'I-95 to Waltham': ['i:95', 'I-95 to Waltham'],
        'AK-2 W': ['state:2', 'AK-2 W'],
        'Badger Rd to Fairbanks': ['', 'Badger Rd to Fairbanks'],
        'Merge onto 1 New Seward Hwy': ['', 'Merge onto 1 New Seward Hwy'],
        'Seward Hwy North': ['', 'Seward Hwy North'],
        'North Pole / Fairbanks': ['', 'North Pole / Fairbanks'],
        'toward Monkshood Ln': ['', 'toward Monkshood Ln']
    });
});

check('a word label before a colon ("On your right:") stops all reading', () => {
    reads({ 'On your right: Lyn Ary Park': ['', 'On your right: Lyn Ary Park'] });
});

check('Google\'s web directions: the exit as its box, its words out ("Take Exit 11A-11B for "); "the exit" with no number stays', () => {
    reads({
        'Take Exit 11A-11B for I-95 N/I-95 S toward Baltimore/Washington': ['exit:11A-11B,i:95', 'I-95 N/I-95 S toward Baltimore/Washington'],
        'Take the exit onto VA-267 E': ['state:267', 'Take the exit onto VA-267 E'],
        'Take exit toward I-495 N': ['i:495', 'Take exit toward I-495 N']
    });
});

check('US forms: Interstate, US route (with its hyphen or a space) and state route; the exit first, then the shields in line order', () => {
    reads({
        'I-90 W / I-95 N': ['i:90,i:95', 'I-90 W / I-95 N'],
        'US 1': ['us:1', 'US 1'],
        'Exit 23B: I-95 N toward Waltham': ['exit:23B,i:95', 'I-95 N toward Waltham'],
        'Merge onto I-95 North': ['i:95', 'Merge onto I-95 North'],
        'US-20 W toward Waltham': ['us:20', 'US-20 W toward Waltham'],
        'MA-128 N': ['state:128', 'MA-128 N'],
        'I-93 S / US-1 S': ['i:93,us:1', 'I-93 S / US-1 S'],
        'Take Exit 23B for I-95 N toward Waltham': ['exit:23B,i:95', 'I-95 N toward Waltham'],
        'Exit 25 toward I-90 W / Boston': ['exit:25,i:90', 'toward I-90 W / Boston']
    });
});

check('other countries\' roads and US streets that look like routes stay text', () => {
    reads({
        'A 9': ['', 'A 9'],
        'M25': ['', 'M25'],
        'A1(M)': ['', 'A1(M)'],
        'E45': ['', 'E45'],
        'AP-7': ['', 'AP-7'],
        'ON-401': ['', 'ON-401'],
        'Hwy 401': ['', 'Hwy 401'],
        'G4': ['', 'G4'],
        '\u041c-11': ['', '\u041c-11'],   /* Russia's, with a Cyrillic M */
        'I St NW': ['', 'I St NW'],
        'E 45th St': ['', 'E 45th St']
    });
});

check('an exit in brackets goes with its brackets ("I-95 N (Exit 4)")', () => {
    reads({
        'I-95 N (Exit 4)': ['exit:4,i:95', 'I-95 N'],
        'Main St (Exit 12A) toward Boston': ['exit:12A', 'Main St toward Boston']
    });
});

check('at most two shields, the text whole; the same route once', () => {
    reads({
        'I-93 S / US-1 S / MA-3 S toward Boston': ['i:93,us:1', 'I-93 S / US-1 S / MA-3 S toward Boston'],
        'Take Exit 11A-11B for I-95 N/I-95 S toward Baltimore/Washington': ['exit:11A-11B,i:95', 'I-95 N/I-95 S toward Baltimore/Washington']
    });
});

check('the marks hold what the render takes: kinds exit, i, us, state; labels 1-7 of 0-9, A-Z and -', () => {
    const r = roadLine('Exit 23B: I-95 N / US-1 / MA-128');
    assert.deepStrictEqual(r.marks, [{ kind: 'exit', label: '23B' }, { kind: 'i', label: '95' }, { kind: 'us', label: '1' }]);
    /* an exit number the box cannot hold stays as words */
    reads({ 'Take Exit 141A-141B for I-95 N': ['i:95', 'Take Exit 141A-141B for I-95 N'] });
    assert.strictEqual(marksField([]), '');
});

check('the line as one plain line: runs of spaces one, U+2010 and U+2011 as hyphens; no text, no marks', () => {
    reads({
        '  Take Exit 7:   I\u201090 E  toward  Boston ': ['exit:7,i:90', 'I\u201090 E toward Boston'],
        'US\u201120': ['us:20', 'US\u201120'],
        '': ['', '']
    });
    assert.deepStrictEqual(roadLine(undefined), { marks: [], text: '' });
});

console.log(`${passed}/${passed} passed`);
