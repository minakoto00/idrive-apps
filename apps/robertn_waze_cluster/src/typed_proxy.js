// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
/**
 * typed_proxy - one of the SDK's typed SOME/IP proxies, set up when first
 * asked for (turn_guide.js, drive_mode.js).
 *
 * get() -> Promise<proxy | null>. null, for good, is the head unit without
 * it: the proxy lacks what usable(proxy) looks for, or its build is still
 * refused GRACE_MS after the first try. A refusal before that may only be
 * the head unit still starting, the app being started with it, so the build
 * is tried again. missing(why) is then called once. Rejected while the
 * proxy cannot be set up (refused within the grace, slow, or failing to
 * start), which is tried again after retryMs, then less often; the error's
 * refused is true while the last try was a refusal.
 *
 * The grace runs from the first try, not from the app's start: a setting
 * turned on, or the HUD map showing, may come much later.
 */
'use strict';

const { monotonicMs } = require('./clock.js');
const { within } = require('./profile_sync.js');

const SETUP_RETRY_MS = 10000;
const SETUP_RETRY_MAX_MS = 30000;
const GRACE_MS = 180000;

/* options: usable(proxy), missing(why), refused() (a build refused within
 * the grace, called once), setupMs, retryMs, retryMaxMs, graceMs. */
function lazyProxy(someipBuilders, iface, instance, options) {
    const o = options;
    const retryMax = o.retryMaxMs || SETUP_RETRY_MAX_MS;
    const graceMs = o.graceMs === undefined ? GRACE_MS : o.graceMs;
    let retryMs = o.retryMs || SETUP_RETRY_MS;
    let proxy = null;
    let none = false;
    let starting = null;
    let retryAt = 0;
    let firstAt = 0;
    let refusedSaid = false;
    let refusedLast = false;
    const error = (text) => Object.assign(new Error(text), { refused: refusedLast });
    const noProxy = (why) => {
        none = true;
        o.missing(why);
        return null;
    };
    const refused = (e) => {
        const why = `no ${iface} proxy (${e && e.message})`;
        if (monotonicMs() - firstAt >= graceMs) {
            return noProxy(why);
        }
        if (!refusedSaid && o.refused) {
            refusedSaid = true;
            o.refused();
        }
        refusedLast = true;
        throw error(why);
    };
    return () => {
        if (proxy || none) {
            return Promise.resolve(proxy);
        }
        if (starting) {
            return starting;
        }
        if (monotonicMs() < retryAt) {
            return Promise.reject(error(`${iface} proxy: set up again later`));
        }
        firstAt = firstAt || monotonicMs();
        refusedLast = false;
        starting = within(Promise.resolve()
            .then(() => someipBuilders.buildTypedProxy(iface, instance))
            .then((p) => (o.usable(p) ? p.init().then(() => p) : noProxy('nothing to read it with')), refused), o.setupMs, `${iface} proxy`)
            .then((p) => {
                starting = null;
                proxy = p;
                return p;
            }, (e) => {
                starting = null;
                retryAt = monotonicMs() + retryMs;
                retryMs = Math.min(retryMs * 2, retryMax);
                throw e;
            });
        return starting;
    };
}

module.exports = { lazyProxy, SETUP_RETRY_MS, SETUP_RETRY_MAX_MS, GRACE_MS };
