// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
/* The HUD's turn card: the next turn of the phone's route (or of BMW's own
 * navigation), drawn beside the HUD map from what the app reads of BMW's
 * guidance service and tells with a control {"cmd":"turn"} (control.h); and
 * the arrival, the trip's arrival time, time left and distance, told with
 * {"cmd":"eta"}, in the map's lower right corner.
 *
 *   Example Street                 [arrow] 450 m      <- the row, over the map
 *   +----------------------------------------------+
 *   |                  the map                     |
 *   |                       17:42    23     8.8    |  <- the arrival, in it
 *   |                     arrival   min      km    |
 *   +----------------------------------------------+
 *                                    | ^ | ^ |^r>|   <- the lanes, under it
 *
 * The row is as wide as the map: the street at its left end, the arrow and
 * the distance at its right end. The lanes end at the map's right edge, so
 * the HUD's bottom left stays free for the car's own speed and limit sign.
 * Both are sized by the card's size (50 to 150 %) and moved together by its
 * offset, each held inside the HUD's scene; nothing keeps them off the map,
 * which the size and the offset are there for. The arrival, on or off by
 * itself, is sized by the card's size too but stays with the map. */
#ifndef WOC_HUD_CARD_H
#define WOC_HUD_CARD_H

#include <stdint.h>
#include <stdlib.h>

#include <map>
#include <string>

namespace woc {

/* The next turn as the app tells it (the app's turn_decode.js). */
struct Turn {
    std::string arrow;   /* straight, left, offramp_right, roundabout, arrive... (card_pick.h); empty: no turn */
    std::string exit;    /* a roundabout's exit number, or empty (logged, not drawn) */
    std::string angle;   /* a roundabout's exit, degrees clockwise from straight on (0-359), or empty */
    std::string side;    /* the side traffic drives on at a roundabout: left, right, or empty (right) */
    std::string dist;    /* "450 m", or empty */
    std::string road;    /* the street's name, or empty */
    std::string lanes;   /* "s*,s+r*,r": each lane's arrows, * on the one to take; or empty */
    std::string marks;   /* "exit:23B,i:95": the exit's box and the routes' shields before the road, in order (card_draw.h); or empty */

    bool empty() const { return arrow.empty(); }
    bool operator==(const Turn &o) const
    {
        return arrow == o.arrow && exit == o.exit && angle == o.angle && side == o.side && dist == o.dist && road == o.road &&
               lanes == o.lanes && marks == o.marks;
    }
    bool operator!=(const Turn &o) const { return !(*this == o); }
};

/* The trip as the app tells it, each part as drawn (the app converts the
 * distance to the unit chosen). */
struct Eta {
    std::string arrival;     /* "17:42", or empty */
    std::string left;        /* the time left: "23" in minutes, "1:05" from an hour; or empty */
    std::string left_unit;   /* "min" or "hr" */
    std::string dist;        /* the distance left: "8.8", or empty */
    std::string dist_unit;   /* "km", "mi", "m" or "ft" */
    std::string traffic;     /* the time left's colour: green, yellow, red; empty: green */

    bool empty() const { return arrival.empty() && left.empty() && dist.empty(); }
    bool operator==(const Eta &o) const
    {
        return arrival == o.arrival && left == o.left && left_unit == o.left_unit && dist == o.dist && dist_unit == o.dist_unit &&
               traffic == o.traffic;
    }
    bool operator!=(const Eta &o) const { return !(*this == o); }
};

const unsigned kCardMinPct = 50, kCardMaxPct = 150, kCardDefaultPct = 100;
const int kCardMoveMax = 800;
/* How many lanes the card shows at most (the app sends no more). */
const unsigned kCardLanes = 6;

/* The card's settings. */
/* The HUD map shorter while the card is on, to leave room for the row and
 * the lanes: 0-40 % of its height cut, half at the top and half at the
 * bottom, the width kept (MapFeed). 20 % in the shipped configuration. */
const unsigned kCardCropMax = 40, kCardCropDefault = 20;

struct CardConfig {
    bool on = false;                  /* the turn card: the row and the lanes */
    unsigned pct = kCardDefaultPct;   /* its size, and the arrival's, % of the drawn one */
    int dx = 0, dy = 0;               /* moved from its place by the map, the HUD scene's pixels */
    unsigned crop = 0;                /* % of the HUD map's height cut while the turn card is on (kCardCropMax at most) */
    bool eta = false;                 /* the arrival */
    bool miles = false;               /* the app's distances in miles: kept and told back only, the app converts them */
};

/* The rows cut at the top of a picture h rows high, and as many at the
 * bottom, for crop_pct % in all: even (4:2:0 chroma), rounded down. */
inline uint32_t card_crop_rows(uint32_t h, unsigned crop_pct)
{
    const unsigned pct = crop_pct > kCardCropMax ? kCardCropMax : crop_pct;
    return (uint32_t)(((uint64_t)h * pct / 200) & ~(uint64_t)1);
}

struct CardRect {
    int x = 0, y = 0;
    unsigned w = 0, h = 0;
};

/* Where the card's two pictures and the arrival's go, the size they are
 * drawn at and the card's offset as far as it went. */
struct CardLayout {
    CardRect top, lanes, eta;
    float scale = 1.0f;
    int dx = 0, dy = 0;
};

namespace card_detail {

/* The design's measures at 100 %: the row's height and its gap to the map,
 * a lane's width, the lanes' height and their gap to the map. The arrow
 * and each lane's icon are the same 36 px square. */
const int kRowH = 44, kRowGap = 12, kLaneW = 36, kLanesH = 36, kLanesGap = 14;
/* The arrival's: three columns up to 75 wide (a value of four digits and a
 * colon, card_draw.h), 26 apart, in a block 44 high whose right edge is 14
 * in from the map's and whose bottom is 12 above the map's; its picture is
 * kEtaEdge larger on every side, for the lettering's black edge. */
const int kEtaColW = 75, kEtaGap = 26, kEtaW = 3 * kEtaColW + 2 * kEtaGap, kEtaH = 44, kEtaRight = 14, kEtaBottom = 12, kEtaEdge = 4;

inline int scaled(int v, float s) { return (int)(v * s + 0.5f); }
inline int held(int v, int lo, int hi) { return v < lo ? lo : v > hi ? hi : v; }

}  // namespace card_detail

/* The layout on a target of tw x th whose map is at `map`. */
inline CardLayout card_layout(unsigned tw, unsigned th, const CardRect &map, const CardConfig &c)
{
    using namespace card_detail;
    CardLayout l;
    const unsigned pct = c.pct < kCardMinPct ? kCardMinPct : c.pct > kCardMaxPct ? kCardMaxPct : c.pct;
    l.scale = pct / 100.0f;
    const int w = (int)tw, h = (int)th;

    l.top.w = map.w < tw ? map.w : tw;
    l.top.h = (unsigned)held(scaled(kRowH, l.scale), 1, h);
    const int top_x = held(map.x, 0, w - (int)l.top.w);
    const int top_y = held(map.y - scaled(kRowGap, l.scale) - (int)l.top.h, 0, h - (int)l.top.h);
    l.top.x = held(top_x + c.dx, 0, w - (int)l.top.w);
    l.top.y = held(top_y + c.dy, 0, h - (int)l.top.h);
    l.dx = l.top.x - top_x;
    l.dy = l.top.y - top_y;

    l.lanes.w = (unsigned)held(scaled(kLaneW * (int)kCardLanes + 2, l.scale), 1, w);
    l.lanes.h = (unsigned)held(scaled(kLanesH, l.scale), 1, h);
    const int lanes_x = map.x + (int)map.w - (int)l.lanes.w;
    const int lanes_y = map.y + (int)map.h + scaled(kLanesGap, l.scale);
    l.lanes.x = held(held(lanes_x, 0, w - (int)l.lanes.w) + l.dx, 0, w - (int)l.lanes.w);
    l.lanes.y = held(held(lanes_y, 0, h - (int)l.lanes.h) + l.dy, 0, h - (int)l.lanes.h);

    const int edge = scaled(kEtaEdge, l.scale);
    l.eta.w = (unsigned)held(scaled(kEtaW, l.scale) + 2 * edge, 1, w);
    l.eta.h = (unsigned)held(scaled(kEtaH, l.scale) + 2 * edge, 1, h);
    l.eta.x = held(map.x + (int)map.w - scaled(kEtaRight, l.scale) + edge - (int)l.eta.w, 0, w - (int)l.eta.w);
    l.eta.y = held(map.y + (int)map.h - scaled(kEtaBottom, l.scale) + edge - (int)l.eta.h, 0, h - (int)l.eta.h);
    return l;
}

/* What a control {"cmd":"hud",...} (control.h) does to the cards' settings. */
enum class CardSet {
    Same,      /* it names none of their keys */
    Set,       /* each key it names taken */
    Refused,   /* one out of range: none taken */
};

/* The cards' keys a control {"cmd":"hud",...} has, over *c: hud_card,
 * hud_card_pct, hud_card_x, hud_card_y, hud_card_crop, hud_eta and
 * hud_miles, each a whole number in its range. Refused: *c as it was,
 * *why says which key. */
inline CardSet read_card_settings(const std::map<std::string, std::string> &msg, CardConfig *c, std::string *why)
{
    struct Key {
        const char *name;
        long lo, hi, value;
    } keys[] = {{"hud_card", 0, 1, c->on},
                {"hud_card_pct", kCardMinPct, kCardMaxPct, c->pct},
                {"hud_card_x", -kCardMoveMax, kCardMoveMax, c->dx},
                {"hud_card_y", -kCardMoveMax, kCardMoveMax, c->dy},
                {"hud_card_crop", 0, kCardCropMax, c->crop},
                {"hud_eta", 0, 1, c->eta},
                {"hud_miles", 0, 1, c->miles}};
    bool any = false;
    for (Key &k : keys) {
        auto f = msg.find(k.name);
        if (f == msg.end())
            continue;
        any = true;
        char *end = nullptr;
        const long n = strtol(f->second.c_str(), &end, 10);
        if (f->second.empty() || *end || n < k.lo || n > k.hi) {
            *why = std::string(k.name) + " " + f->second + " out of range (" + std::to_string(k.lo) + ".." + std::to_string(k.hi) + ")";
            return CardSet::Refused;
        }
        k.value = n;
    }
    if (!any)
        return CardSet::Same;
    c->on = keys[0].value == 1;
    c->pct = (unsigned)keys[1].value;
    c->dx = (int)keys[2].value;
    c->dy = (int)keys[3].value;
    c->crop = (unsigned)keys[4].value;
    c->eta = keys[5].value == 1;
    c->miles = keys[6].value == 1;
    return CardSet::Set;
}

}  // namespace woc

#endif
