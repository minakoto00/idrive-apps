// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
/**
 * clock - milliseconds that only go forward, for waits and time limits. The
 * app starts with the head unit, whose clock may still be set after that: a
 * wait counted with Date.now() would then last as long as the step.
 */
'use strict';

function monotonicMs() {
    const t = process.hrtime();
    return t[0] * 1000 + t[1] / 1e6;
}

module.exports = { monotonicMs };
