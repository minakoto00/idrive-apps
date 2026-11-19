// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
/* Where the HUD's turn card goes (hud_card.h, card_layout): the row with
 * the street, the arrow and the distance over the map, the lanes under its
 * right end, both sized by the card's size and moved by its offset, inside
 * the HUD's scene; the arrival in the map's lower right corner; and the
 * cards' settings a control sets. The numbers are the chosen design's (an
 * 800x480 HUD, the map 480x212 at 160,84), worked by hand. */
#include "hud_card.h"

#include <stdio.h>

#include <map>
#include <string>

using namespace woc;

static int failures = 0;

static void expect(bool ok, const char *what)
{
    if (!ok) {
        fprintf(stderr, "FAIL: %s\n", what);
        failures++;
    }
}

static bool is(const CardRect &r, int x, int y, unsigned w, unsigned h)
{
    if (r.x == x && r.y == y && r.w == w && r.h == h)
        return true;
    fprintf(stderr, "  got %d,%d %ux%u, not %d,%d %ux%u\n", r.x, r.y, r.w, r.h, x, y, w, h);
    return false;
}

static CardConfig card(unsigned pct, int dx, int dy)
{
    CardConfig c;
    c.on = true;
    c.pct = pct;
    c.dx = dx;
    c.dy = dy;
    return c;
}

/* The arrival in the map's lower right corner: its block, 277x44 at 100 %
 * (three values of four digits and a colon, 75 wide, 26 apart), ends 14 in
 * from the map's right edge and 12 above its bottom; the picture is 4 px
 * larger on every side for the black edge. It follows the map, not the
 * card's offset, held inside the HUD's scene. */
static void the_arrival()
{
    const CardRect map{160, 84, 480, 212};   /* its right edge at 640, its bottom at 296 */
    expect(is(card_layout(800, 480, map, card(100, 0, 0)).eta, 345, 236, 285, 52), "the arrival: in the map's lower right corner");
    expect(is(card_layout(800, 480, map, card(50, 0, 0)).eta, 492, 266, 143, 26), "half size: half as large, 7 in and 6 up, a 2 px edge");
    expect(is(card_layout(800, 480, map, card(150, 0, 0)).eta, 197, 206, 428, 78), "one and a half: 21 in and 18 up, a 6 px edge");
    expect(is(card_layout(800, 480, map, card(100, 100, -5)).eta, 345, 236, 285, 52), "the card's offset leaves it where it is");
    expect(is(card_layout(800, 480, CardRect{100, 84, 480, 212}, card(100, 0, 0)).eta, 285, 236, 285, 52), "the map moved: it goes with it");
    expect(is(card_layout(800, 480, CardRect{0, 84, 200, 212}, card(100, 0, 0)).eta, 0, 236, 285, 52),
           "a map too narrow for it at the HUD's left edge: held inside the HUD");
    expect(is(card_layout(200, 100, CardRect{0, 0, 200, 100}, card(150, 0, 0)).eta, 0, 10, 200, 78), "a target narrower than it: cut to it");
}

static CardSet set(std::map<std::string, std::string> msg, CardConfig *c, std::string *why)
{
    msg["cmd"] = "hud";
    return read_card_settings(msg, c, why);
}

/* A control {"cmd":"hud",...}'s settings of the HUD's cards (control.h):
 * the keys it has over the settings in effect; one out of range changes
 * nothing. */
static void the_settings()
{
    CardConfig c;
    std::string why;
    expect(set({{"hud_eta", "1"}}, &c, &why) == CardSet::Set && c.eta && !c.on && !c.miles && c.pct == 100,
           "hud_eta 1: the arrival on, nothing else changed");
    expect(set({{"hud_miles", "1"}}, &c, &why) == CardSet::Set && c.miles && c.eta, "hud_miles 1: miles, the arrival still on");
    expect(set({{"hud_eta", "0"}}, &c, &why) == CardSet::Set && !c.eta && c.miles, "hud_eta 0: the arrival off, still miles");
    expect(set({{"hud_miles", "0"}}, &c, &why) == CardSet::Set && !c.miles, "hud_miles 0: kilometres");
    expect(set({{"hud_card", "1"}, {"hud_card_pct", "120"}, {"hud_card_crop", "30"}}, &c, &why) == CardSet::Set && c.on && c.pct == 120 &&
               c.crop == 30 && !c.eta,
           "the turn card's keys as before");
    const CardConfig before = c;
    const char *const bad[][2] = {{"hud_eta", "2"}, {"hud_eta", ""}, {"hud_miles", "yes"}, {"hud_miles", "-1"}, {"hud_card_pct", "40"}};
    bool refused = true;
    for (const auto &b : bad) {
        std::map<std::string, std::string> msg{{"hud_eta", "1"}};   /* a good one beside it, not taken either */
        msg[b[0]] = b[1];
        CardConfig t = before;
        why.clear();
        refused = refused && set(msg, &t, &why) == CardSet::Refused && t.eta == before.eta && t.on == before.on &&
                  t.pct == before.pct && t.miles == before.miles && why.find(b[0]) != std::string::npos;
    }
    expect(refused, "one out of range: refused, saying which, nothing changed");
    CardConfig t = before;
    expect(set({{"on", "1"}, {"hud_width_pct", "60"}}, &t, &why) == CardSet::Same && t.pct == before.pct, "no key of the cards: the same");
}

/* A turn is the same only with the same marks before its road (the exit's
 * box and the routes' shields), so new marks draw the row again. */
static void the_marks()
{
    Turn a;
    a.arrow = "offramp_right";
    a.dist = "0.3 mi";
    a.road = "I-95 N toward Waltham";
    Turn b = a;
    expect(a == b && !(a != b), "the same turn is the same");
    b.marks = "exit:23B,i:95";
    expect(a != b && !(a == b), "marks told where there were none: another turn");
    Turn c = b;
    c.marks = "exit:23B,i:93";
    expect(b != c, "other marks: another turn");
    c.marks = b.marks;
    expect(b == c, "the same marks again: the same turn");
}

int main()
{
    const CardRect map{160, 84, 480, 212};

    CardLayout l = card_layout(800, 480, map, card(100, 0, 0));
    expect(is(l.top, 160, 28, 480, 44), "the row is as wide as the map, 44 high, 12 above it");
    expect(is(l.lanes, 422, 310, 218, 36), "the lanes end at the map's right edge, 14 under it, room for six 36 wide");
    expect(l.dx == 0 && l.dy == 0 && l.scale == 1.0f, "not moved, at its drawn size");

    l = card_layout(800, 480, map, card(50, 0, 0));
    expect(is(l.top, 160, 56, 480, 22) && is(l.lanes, 531, 303, 109, 18) && l.scale == 0.5f, "half size: closer to the map");
    l = card_layout(800, 480, map, card(110, 0, 0));
    expect(is(l.top, 160, 23, 480, 48) && is(l.lanes, 400, 311, 240, 40), "110 %: each measure rounded");
    l = card_layout(800, 480, map, card(150, 0, 0));
    expect(is(l.top, 160, 0, 480, 66), "one and a half: no room over the map, the row starts at the HUD's top");
    expect(is(l.lanes, 313, 317, 327, 54) && l.dy == 0, "and the lanes stay under the map");

    expect(card_layout(800, 480, map, card(20, 0, 0)).scale == 0.5f, "a size under 50 % is 50 %");
    expect(card_layout(800, 480, map, card(400, 0, 0)).scale == 1.5f, "a size over 150 % is 150 %");

    l = card_layout(800, 480, map, card(100, 100, -5));
    expect(is(l.top, 260, 23, 480, 44) && is(l.lanes, 522, 305, 218, 36) && l.dx == 100 && l.dy == -5,
           "moved: the row and the lanes go together");
    l = card_layout(800, 480, map, card(100, -200, 0));
    expect(is(l.top, 0, 28, 480, 44) && l.dx == -160 && is(l.lanes, 262, 310, 218, 36),
           "moved past the left edge: held at it, the offset as far as it went");
    l = card_layout(800, 480, map, card(100, 400, -400));
    expect(is(l.top, 320, 0, 480, 44) && l.dx == 160 && l.dy == -28, "held at the right and top edges");
    l = card_layout(800, 480, map, card(100, 0, 500));
    expect(is(l.top, 160, 436, 480, 44) && l.dy == 408, "held at the bottom edge");
    expect(is(l.lanes, 422, 444, 218, 36), "the lanes held inside the HUD too");

    l = card_layout(800, 480, CardRect{280, 187, 240, 106}, card(100, 0, 0));
    expect(is(l.top, 280, 131, 240, 44) && is(l.lanes, 302, 307, 218, 36), "a small map: a narrow row, the lanes still end at its right edge");
    l = card_layout(800, 480, CardRect{60, 0, 680, 300}, card(100, 0, 0));
    expect(is(l.top, 60, 0, 680, 44) && l.dy == 0, "a map at the HUD's top: the row at the top, over it");
    l = card_layout(800, 480, CardRect{60, 180, 680, 300}, card(100, 0, 0));
    expect(is(l.lanes, 522, 444, 218, 36), "a map at the HUD's bottom: the lanes at the bottom, over it");
    l = card_layout(200, 100, CardRect{0, 0, 200, 100}, card(150, 0, 0));
    expect(is(l.top, 0, 0, 200, 66) && is(l.lanes, 0, 46, 200, 54), "a target smaller than the lanes: cut to it");

    /* the map shorter while the card is on: rows cut at the top, as many at the bottom */
    expect(card_crop_rows(480, 0) == 0, "crop 0: nothing cut");
    expect(card_crop_rows(480, 20) == 48, "crop 20 % of 480: 48 rows at the top and 48 at the bottom");
    expect(card_crop_rows(480, 5) == 12 && card_crop_rows(300, 5) == 6, "always an even count (4:2:0 chroma), rounded down");
    expect(card_crop_rows(480, 90) == card_crop_rows(480, kCardCropMax), "over kCardCropMax: held to it");
    expect(kCardCropMax == 40 && kCardCropDefault == 20 && CardConfig().crop == 0, "0-40 %, 20 % by default in the configuration, none in a bare CardConfig");

    the_arrival();
    the_settings();
    the_marks();
    if (failures)
        return 1;
    printf("hud_card_test: ok\n");
    return 0;
}
