// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
/**
 * road_marks - the turn card's street line as the marks the render draws
 * before it: a motorway exit's number in its box (Google Maps' exit box)
 * and the shields of the routes the line names. Pure: the car gives only
 * the plain text (GuidanceEventList's description), so it is read.
 *
 * roadLine(text) -> { marks, text }
 *   marks  [{ kind, label }], drawn left to right before the text: at most
 *          one exit, first, then at most SHIELDS_MAX shields in the line's
 *          order, each kind and label once
 *          kind   exit (the exit box), i (Interstate), us (US route),
 *                 state (state route)
 *          label  1 to LABEL_MAX characters of 0-9, A-Z and -: "23B",
 *                 "11A-11B", "95", "128"
 *   text   the line as one plain line, the exit's words taken out ("Take
 *          Exit 23B for " goes); a route's words stay
 * marksField(marks) -> the {"cmd":"turn"} field marks, "exit:23B,i:95";
 *   '' with none.
 *
 * US forms only; any other line is all text. A route needs its hyphen
 * (I-95, US-1, MA-128; "US 1" with a space too; U+2010 and U+2011 are
 * hyphens), a US state's or DC's code, 1-3 digits and a capital letter
 * maybe, a direction after it maybe (N, North, ...); before it the start, a
 * space, / or (, after it the end, a space, /, , or ). The exit: "Exit" and
 * a number such as 23B or 11A-11B, "Take " before it and ":" or " for"
 * after it taken out with it. A word label before a colon ("On your
 * right: ...") stops all reading. Written for the road line review, from
 * no other code.
 */
'use strict';

/* the render's limits: two shields at most, a label's characters */
const SHIELDS_MAX = 2;
const LABEL_MAX = 7;

const STATES = ['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME',
    'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC',
    'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY', 'DC'];
const HYPHEN = '[-\u2010\u2011]';
/* a route: the Interstate's I, US, or a state's code; its number */
const ROUTE = `(?:^|[ /(])(?:(I)${HYPHEN}|(US)(?:${HYPHEN}| )|(?:${STATES.join('|')})${HYPHEN})([1-9][0-9]{0,2}[A-Z]?)` +
    '(?: (?:N|S|E|W|North|South|East|West))?(?=$|[ /,)])';
/* the exit's words; what was before "Take" kept */
const EXIT = /(^|[ (])(?:Take )?[Ee]xit ([0-9]{1,3}[A-Z]?(?:-[0-9]{0,3}[A-Z]?)?)(?=$|[ :,)])(?::| for)?/;
/* "On your left: ..." and the like: words, no digits, then a colon */
const LABEL = /^[A-Za-z ]+:/;

const oneLine = (text) => text.replace(/\s+/g, ' ').trim();

/* The exit's mark and the line without its words, or null: no exit, or a
 * number the box cannot hold (it stays as words). */
function exitOf(text) {
    const m = EXIT.exec(text);
    if (!m || m[2].length > LABEL_MAX) {
        return null;
    }
    /* an exit in brackets goes with its brackets */
    const rest = (text.slice(0, m.index) + m[1] + text.slice(m.index + m[0].length)).replace(/\( *\)/g, ' ');
    return { mark: { kind: 'exit', label: m[2] }, text: oneLine(rest) };
}

/* The routes the line names, in its order, each once. */
function shieldsOf(text) {
    const route = new RegExp(ROUTE, 'g');
    const found = [];
    let m;
    while ((m = route.exec(text))) {
        found.push({ kind: m[1] ? 'i' : m[2] ? 'us' : 'state', label: m[3] });
    }
    return found.filter((s, i) => found.findIndex((x) => x.kind === s.kind && x.label === s.label) === i);
}

function roadLine(line) {
    const text = oneLine(String(line || ''));
    if (LABEL.test(text)) {
        return { marks: [], text };
    }
    const exit = exitOf(text);
    const rest = exit ? exit.text : text;
    return { marks: (exit ? [exit.mark] : []).concat(shieldsOf(rest).slice(0, SHIELDS_MAX)), text: rest };
}

const marksField = (marks) => marks.map((m) => `${m.kind}:${m.label}`).join(',');

module.exports = { roadLine, marksField };
