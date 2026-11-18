// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
/* The HUD turn card's two image layers and the arrival's (hud_card.h,
 * card_draw.h) on the HUD feed's connection to the cluster renderer: the
 * row, the lanes and the arrival, above the map's layer in the stack, and
 * like it contending for the HUD's slot, giving way to the stock HMI's
 * pop-ups or not, and visible only while the map is. So neither shows
 * without the map, nor keeps the HUD's slot by itself.
 *
 * The row and the lanes are there while the turn card is on, the arrival's
 * while the arrival is, and the HUD has a map layer. A turn or a trip
 * changes their pictures only: what differs from the picture shown goes as
 * one rectangle, and no turn or trip is a clear picture, so a picture is
 * never shown before its pixels. A picture is drawn again only when what it
 * shows changes (a new distance leaves the lanes alone), or its size or
 * scale. A layer is made again only when its size changes (the map's width,
 * the card's size); a move sets its place. The arrival's layer is as wide
 * as its widest trip, so a new minute only draws again. */
#ifndef WOC_CARD_LAYERS_H
#define WOC_CARD_LAYERS_H

#include <stdint.h>
#include <string>

#include "card_draw.h"
#include "cluster_render/client.h"
#include "hud_card.h"

namespace woc {

class CardLayers {
public:
    explicit CardLayers(cr::Client *client) : client_(client) {}

    void set_config(const CardConfig &c);
    /* The turn to draw; an empty one: none. */
    void set_turn(const Turn &t);
    /* The trip the arrival draws; an empty one: none. */
    void set_eta(const Eta &e);
    /* The HUD map's layer: its target's size, its rect, whether it is
     * visible and gives way. tw 0: the HUD has no map layer. */
    void follow(unsigned tw, unsigned th, const CardRect &map, bool visible, bool yield);
    /* The offset the card is at: as far as it went inside the HUD once
     * placed, as asked until then. */
    int dx() const { return placed_ ? layout_.dx : cfg_.dx; }
    int dy() const { return placed_ ? layout_.dy : cfg_.dy; }
    bool owns(uint32_t ref) const { return ref && (ref == row_.ref || ref == lanes_.ref || ref == arrival_.ref); }
    /* The renderer refused one of its layers: no card nor arrival until
     * their settings change or the HUD's map layer is made again. */
    void refused(const std::string &reason);

private:
    struct Part {
        const char *name;
        uint32_t ref = 0;
        cr::LayerOptions lo;
        CardImage shown;   /* the picture the layer has; empty: none yet */
        std::string drawn; /* what `shown` was drawn from (picture_key) */
        explicit Part(const char *n) : name(n) {}
    };
    void update();
    void place(Part *p, const CardRect &r);
    bool stale(Part *p, const std::string &key);
    void show(Part *p, CardImage m);
    void drop(Part *p);

    cr::Client *client_;
    CardConfig cfg_;
    Turn turn_;
    Eta eta_;
    unsigned tw_ = 0, th_ = 0;
    CardRect map_;
    bool visible_ = false, yield_ = true, refused_ = false, placed_ = false;
    CardLayout layout_;
    Part row_{"turn card row"}, lanes_{"turn card lanes"}, arrival_{"arrival"};
};

}  // namespace woc

#endif
