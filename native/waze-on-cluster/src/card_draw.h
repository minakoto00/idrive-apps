// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
/* The HUD turn card's two pictures (hud_card.h), drawn on the head unit:
 * RGBA, straight alpha, clear where nothing is drawn (black and clear are
 * both see-through on a HUD).
 *
 * The row, 44 high at 100 %: the street's name from the left edge (26 px
 * lettering, cut with an ellipsis short of the arrow), and at the right
 * end the arrow in a 36 px square, then the distance (28 px digits, its
 * unit 26 px), all centred on the row's middle. What has no room is left
 * out: first the name, then the marks, then the distance. A name with a
 * letter the lettering lacks (hud_card_font.h), or that is not UTF-8, is left
 * out whole, never drawn in part.
 *
 * The marks the app reads in the street's line (Turn::marks,
 * "exit:23B,i:95", kind:label each, a label 1-7 of 0-9, A-Z and "-") come
 * first, from the left edge in their order, 6 apart, and the name 10 after
 * the last. An Interstate (i), a US route (us) and a state route (state)
 * are OSM Americana's shields, 28 high, the number as large as fits inside;
 * the exit (exit) is Google Maps' exit box, a white outline 26 high, the
 * number (18 px) and an arrow up and toward the exit, to the left when the
 * turn's arrow name ends in _left. A label's digits are the digits'
 * lettering, its letters the text's. A mark is drawn only if it has room
 * before the arrow, and the name gets what is left; a kind this build does
 * not know, or a label it cannot draw, is left out. A US or state route's
 * edge and number are black, which a HUD shows as gaps in its white.
 *
 * The arrows are icons (card_pick.h), white, with the road not taken and a
 * roundabout's ring grey; keeping to a side is the card's own Y, and an
 * arrow name this build does not know draws as "follow" (a dot).
 *
 * The lanes: up to kCardLanes places 36 wide at 100 %, ending at the right
 * edge, a dashed grey line between them; each lane is its arrows' icon, the
 * arrow to take white, the others grey.
 *
 * The arrival, after Apple Maps' CarPlay ETA card: up to three columns from
 * the right edge, 26 apart at 100 %, the arrival time, the time left and
 * the distance, each a value (28 px digits) over its label (16 px grey
 * lettering: "arrival", then the units the app tells), centred on the
 * wider of the two. The arrival and the distance are white, the time left
 * green, yellow or red as the traffic is. All of it has a black edge
 * (hud_card.h kEtaEdge) under it: black shows nothing on a HUD, so the
 * edge cuts the map back around each letter. A column whose value is empty,
 * or with a character its lettering lacks, is left out; and what has no
 * room, from the left. */
#ifndef WOC_CARD_DRAW_H
#define WOC_CARD_DRAW_H

#include <stdint.h>
#include <string>
#include <vector>

#include "hud_card.h"

namespace woc {

struct CardImage {
    unsigned w = 0, h = 0;
    std::vector<uint8_t> rgba;   /* w * h * 4 */
};

/* The row for a turn, w x h, drawn at `scale` (1: a row 44 high). */
void draw_card_row(const Turn &turn, float scale, unsigned w, unsigned h, CardImage *out);
/* The lanes ("s*,s+r*,r", hud_card.h), w x h, drawn at `scale`. */
void draw_card_lanes(const std::string &lanes, float scale, unsigned w, unsigned h, CardImage *out);
/* The arrival for a trip, w x h, drawn at `scale` (1: a block 44 high,
 * kEtaEdge in from each side). */
void draw_card_eta(const Eta &eta, float scale, unsigned w, unsigned h, CardImage *out);

}  // namespace woc

#endif
