// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
/**
 * render_link - the app's own connection to the render's control socket
 * while its page is closed.
 *
 * The render's control socket has one owner. While the page shows, the
 * page's connection is the owner (waze_cluster_control.js) and this one
 * stays closed: yieldFor(ms), called before the page connects. With the page
 * closed, everything the app still tells the render goes through this one
 * connection, so its parts never take the socket from each other:
 *
 * - the next turn and the arrival for the HUD (turn_guide.js), which keep
 *   it open (open()) while they are in use;
 * - what is told once: another driver's settings (profile_sync.js), a
 *   Sport mode (drive_mode.js), a note for the render's log. post(key, make)
 *   connects for it when there is no connection. It waits for a render that
 *   is not up yet or is owned by another, and is not lost: when the app
 *   starts with the car, the render may still be starting. A later post
 *   with the same key replaces it.
 *
 * make(status) gives the commands to send for the render's status, none when
 * there is nothing (more) to tell. status is the render's last status line
 * on this connection, null without one, and for up to SETTLE_MS after posted
 * commands, until the render's status shows them. A render owned by another
 * (its "busy" answer) is left alone for BUSY_MS, then tried again while open.
 */
'use strict';

const EventEmitter = require('events');
const { monotonicMs } = require('./clock.js');
const { LineSocket, RENDER_PATH } = require('./waze_cluster_control.js');

const BUSY_MS = 10000;
/* the connection stays this long for posted commands at most */
const SETTLE_MS = 800;
/* the connection given up is not made again sooner: made in the same moment as
 * the other's close, it can reach the render first and be turned away */
const REOPEN_MS = 300;

class RenderLink extends EventEmitter {
    /* options: path, log, retryMs, busyMs, settleMs, reopenMs. Emits 'status' at each
     * status line and when the connection goes. */
    constructor(options) {
        super();
        const o = options || {};
        this._busyMs = o.busyMs || BUSY_MS;
        this._settleMs = o.settleMs || SETTLE_MS;
        this._reopenMs = o.reopenMs || REOPEN_MS;
        this._reopenTimer = null;
        this._busyTimer = null;
        this._heldUntil = 0;
        this._heldTimer = null;
        this._socketOpen = false;
        this._closedAt = -Infinity;      /* when the socket was last given up */
        this._settling = null;   /* { makes, timer, status } after posted commands */
        this._wanted = false;
        this._posts = {};        /* by key, make(status) of what is to be told once */
        this.status = null;
        this._socket = new LineSocket({
            path: o.path || RENDER_PATH,
            retryMs: o.retryMs,
            /* its connecting and closing are not worth a log line each */
            log: { info() {}, warn() {} },
            onMessage: (msg) => this._onMessage(msg)
        });
        this._socket.on('close', () => {
            this._endSettling();
            if (this.status !== null) {
                this.status = null;
                this.emit('status');
            }
        });
    }

    /* Connects, and again whenever the connection goes, until close(). */
    open() {
        this._wanted = true;
        this._follow();
    }

    /* Closed, once nothing posted waits any more. */
    close() {
        this._wanted = false;
        this._follow();
    }

    /* The page has the socket, or is about to: closed at once, and not open
     * again for ms. What is posted waits; the page drops what it brings
     * itself. */
    yieldFor(ms) {
        this._heldUntil = monotonicMs() + ms;
        clearTimeout(this._heldTimer);
        this._heldTimer = setTimeout(() => {
            this._heldTimer = null;
            this._heldUntil = 0;   /* the timer may come a little early */
            this._follow();
        }, ms);
        this._follow();
    }

    /* make(status) told once: at once while connected, else as soon as the
     * render can be connected to. */
    post(key, make) {
        if (this.connected()) {
            delete this._posts[key];
            make(this.status).forEach((m) => this.send(m));
            return;
        }
        this._posts[key] = make;
        this._follow();
    }

    drop(key) {
        delete this._posts[key];
        this._follow();
    }

    /* A line for the render's log. */
    note(text) {
        let told = false;
        this.post(`note ${text}`, () => {
            const cmds = told ? [] : [{ cmd: 'note', text }];
            told = true;
            return cmds;
        });
    }

    isOpen() {
        return (this._wanted || Object.keys(this._posts).length > 0 || !!this._settling) && monotonicMs() >= this._heldUntil;
    }

    /* The socket is this connection's, or was within ms: the render may not
     * have seen it close yet, and would turn another connection away. */
    held(ms) {
        return this.isOpen() || monotonicMs() - this._closedAt < ms;
    }

    /* Connected, with the render's status: commands sent now reach it. */
    connected() {
        return this._socket.connected() && this.status !== null;
    }

    send(obj) {
        this._socket.send(obj);
    }

    /* The socket open or closed, as isOpen() says. */
    _follow() {
        if (!this.isOpen()) {
            clearTimeout(this._busyTimer);
            this._busyTimer = null;
            this._endSettling();
            if (this._socketOpen) {
                this._closedAt = monotonicMs();
            }
            this._socketOpen = false;
            this._socket.close();
            this.status = null;
        } else if (!this._busyTimer && !this._socketOpen) {
            const wait = this._closedAt + this._reopenMs - monotonicMs();
            if (wait > 0) {
                clearTimeout(this._reopenTimer);
                this._reopenTimer = setTimeout(() => this._follow(), wait);
                return;
            }
            this._socketOpen = true;
            this._socket.open();
        }
    }

    _endSettling() {
        if (this._settling) {
            clearTimeout(this._settling.timer);
            this._settling = null;
        }
    }

    _onMessage(msg) {
        if (msg.ev !== 'status') {
            return;
        }
        if (msg.state === 'error' && msg.reason === 'busy') {
            /* owned by another, which closes this connection: not at once again */
            this._socketOpen = false;
            this._socket.close();
            this.status = null;
            this._busyTimer = setTimeout(() => {
                this._busyTimer = null;
                this._follow();
            }, this._busyMs);
            this.emit('status');
            return;
        }
        if (this._settling) {
            this._settling.status = msg;
            if (this._settling.makes.every((make) => !make(msg).length)) {
                this._settled();
            }
            return;
        }
        this._take(msg);
    }

    /* A status: what waits is told first, the status said after it. */
    _take(msg) {
        const makes = Object.keys(this._posts).map((key) => this._posts[key]);
        this._posts = {};
        const cmds = makes.reduce((all, make) => all.concat(make(msg)), []);
        if (cmds.length) {
            cmds.forEach((m) => this.send(m));
            this._settling = { makes, status: msg, timer: setTimeout(() => this._settled(), this._settleMs) };
            return;
        }
        this._tell(msg);
    }

    _settled() {
        const status = this._settling.status;
        this._endSettling();
        this._take(status);
    }

    _tell(status) {
        this.status = status;
        this.emit('status');
        this._follow();
    }
}

module.exports = { RenderLink, BUSY_MS };
