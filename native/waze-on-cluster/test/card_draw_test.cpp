// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
/* The HUD turn card's pictures (card_draw.h): the row with the street, the
 * arrow and the distance, the lanes, and the arrival. What is where and in
 * which colour, read from the pixels; the measures are the design's at
 * 100 % (a row 44 high with a 36x36 arrow at its right end, lanes 36 wide
 * and 36 high, the arrival's block 277x44). */
#include "card_draw.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <string>
#include <utility>
#include <vector>

using namespace woc;

static int failures = 0;

static void expect(bool ok, const char *what)
{
    if (!ok) {
        fprintf(stderr, "FAIL: %s\n", what);
        failures++;
    }
}

static const uint8_t *px(const CardImage &m, int x, int y) { return &m.rgba[((size_t)y * m.w + x) * 4]; }
static int alpha(const CardImage &m, int x, int y) { return px(m, x, y)[3]; }

/* Whether any pixel of x0..x1, y0..y1 (inclusive) has ink. */
static bool ink(const CardImage &m, int x0, int y0, int x1, int y1)
{
    for (int y = y0 < 0 ? 0 : y0; y <= y1 && y < (int)m.h; y++)
        for (int x = x0 < 0 ? 0 : x0; x <= x1 && x < (int)m.w; x++)
            if (alpha(m, x, y) > 24)
                return true;
    return false;
}

struct Box {
    int x0 = 1 << 30, y0 = 1 << 30, x1 = -1, y1 = -1;
};

static Box box(const CardImage &m)
{
    Box b;
    for (int y = 0; y < (int)m.h; y++)
        for (int x = 0; x < (int)m.w; x++)
            if (alpha(m, x, y) > 24) {
                b.x0 = x < b.x0 ? x : b.x0;
                b.y0 = y < b.y0 ? y : b.y0;
                b.x1 = x > b.x1 ? x : b.x1;
                b.y1 = y > b.y1 ? y : b.y1;
            }
    return b;
}

/* Solid pixels of x0..x1 that are (r, g, b), and solid ones that are not. */
static void colours(const CardImage &m, int x0, int x1, int r, int g, int b, int *same, int *other)
{
    *same = *other = 0;
    for (int y = 0; y < (int)m.h; y++)
        for (int x = x0; x <= x1; x++) {
            const uint8_t *p = px(m, x, y);
            if (p[3] < 250)
                continue;
            if (abs(p[0] - r) <= 1 && abs(p[1] - g) <= 1 && abs(p[2] - b) <= 1)
                (*same)++;
            else
                (*other)++;
        }
}

static Turn turn(const char *arrow, const char *dist = "", const char *road = "", const char *angle = "", const char *side = "")
{
    Turn t;
    t.arrow = arrow;
    t.dist = dist;
    t.road = road;
    t.angle = angle;
    t.side = side;
    return t;
}

static CardImage row(const Turn &t, float scale = 1.0f, unsigned w = 480, unsigned h = 44)
{
    CardImage m;
    draw_card_row(t, scale, w, h, &m);
    return m;
}

static CardImage lanes(const char *text, float scale = 1.0f, unsigned w = 218, unsigned h = 36)
{
    CardImage m;
    draw_card_lanes(text, scale, w, h, &m);
    return m;
}

/* a is b mirrored left to right within x0..x1. */
static bool mirrored(const CardImage &a, const CardImage &b, int x0, int x1)
{
    for (int y = 0; y < (int)a.h; y++)
        for (int x = x0; x <= x1; x++)
            if (abs(alpha(a, x, y) - alpha(b, x0 + x1 - x, y)) > 3)
                return false;
    return true;
}

/* The arrow alone is in the 36x36 square at the row's right end: x 444..479, y 4..39. */
static void the_row()
{
    CardImage m = row(Turn());
    expect(m.w == 480 && m.h == 44 && m.rgba.size() == 480u * 44 * 4, "the picture is the size asked");
    expect(!ink(m, 0, 0, 479, 43), "no turn: nothing drawn");

    const CardImage right = row(turn("right"));
    Box b = box(right);
    expect(b.x0 >= 444 && b.x1 <= 479 && b.y0 >= 4 && b.y1 <= 39, "an arrow alone is in the 36x36 square at the right end");
    expect(b.x1 >= 474, "the right turn's head points at the right edge");
    expect(alpha(right, 448, 36) >= 250 && px(right, 448, 36)[0] == 255 && px(right, 448, 36)[2] == 255,
           "its stem is solid white, left of the centre");
    expect(alpha(right, 470, 36) == 0, "and nothing is beside the stem");
    int white, other;
    colours(right, 444, 479, 255, 255, 255, &white, &other);
    expect(white > 150 && other == 0, "a plain turn is white only");

    /* the square is 444..479: a mirror image is the same square flipped */
    const struct {
        const char *left, *right;
    } pairs[] = {{"left", "right"},           {"slight_left", "slight_right"},   {"sharp_left", "sharp_right"},
                 {"uturn_left", "uturn_right"}, {"keep_left", "keep_right"},     {"offramp_left", "offramp_right"},
                 {"merge_right", "merge_left"}, {"arrive_left", "arrive_right"}};
    bool mirrors = true;
    for (const auto &p : pairs)
        mirrors = mirrors && mirrored(row(turn(p.left)), row(turn(p.right)), 444, 479);
    expect(mirrors, "each left arrow is its right one mirrored");
    expect(mirrored(row(turn("straight")), row(turn("straight")), 444, 479), "straight on is symmetric");

    const char *names[] = {"straight",      "slight_left",    "left",           "sharp_left",       "uturn_left",
                           "slight_right",  "right",          "sharp_right",    "uturn_right",      "keep_left",
                           "keep_right",    "offramp_left",   "offramp_right",  "merge_left",       "merge_right",
                           "fork3_left",    "fork3_straight", "fork3_right",    "lane_change_left", "lane_change_right",
                           "overpass",      "underpass",      "ferry",          "car_train",        "arrive",
                           "arrive_left",   "arrive_right",   "destination",    "roundabout",       "follow"};
    std::vector<CardImage> all;
    bool each = true, differ = true;
    for (const char *n : names) {
        all.push_back(row(turn(n)));
        each = each && ink(all.back(), 444, 4, 479, 39) && !ink(all.back(), 0, 0, 443, 43) && !ink(all.back(), 444, 0, 479, 3) &&
               !ink(all.back(), 444, 40, 479, 43);
        for (size_t i = 0; i + 1 < all.size(); i++)
            differ = differ && all[i].rgba != all.back().rgba;
    }
    expect(each, "every arrow draws, in its square");
    expect(differ, "and no two arrows are the same picture");
    expect(row(turn("teleport")).rgba == row(turn("follow")).rgba, "an arrow this build does not know is the dot");

    int grey;
    colours(row(turn("keep_right")), 444, 479, 255, 255, 255, &white, &other);
    colours(row(turn("keep_right")), 444, 479, 141, 147, 153, &grey, &other);
    expect(white > 80 && grey > 20, "keeping right: the way to take white, the road left grey");
    colours(row(turn("offramp_right")), 444, 479, 255, 255, 255, &white, &other);
    colours(row(turn("offramp_right")), 444, 479, 141, 147, 153, &grey, &other);
    expect(white > 80 && grey > 20, "a motorway exit: the slip road white, the motorway grey");
    b = box(row(turn("straight")));
    expect(b.x0 + b.x1 >= 922 && b.x0 + b.x1 <= 924, "straight on is centred in its square");

    const CardImage round = row(turn("roundabout", "", "", "90", "right"));
    expect(round.rgba != row(turn("roundabout", "", "", "270", "right")).rgba && round.rgba != row(turn("roundabout")).rgba,
           "a roundabout points at its exit");
    expect(mirrored(round, row(turn("roundabout", "", "", "270", "left")), 444, 479),
           "driving on the left, the same exit the other way round the ring is the mirror image");
    expect(row(turn("roundabout")).rgba == row(turn("roundabout", "", "", "0", "right")).rgba, "with no angle it points straight on");
    Turn third = turn("roundabout", "", "", "90", "right");
    third.exit = "3";
    expect(row(third).rgba == round.rgba, "its exit number is not drawn: Mapbox's roundabout has none");
}

static void the_distance()
{
    const CardImage alone = row(turn("right")), m = row(turn("right", "450 m"));
    Box b = box(m);
    expect(b.x1 >= 470, "the distance ends at the right edge");
    expect(b.x0 < 400 && b.x0 > 330, "the arrow moves left to make room for it");
    expect(!ink(m, 0, 0, 320, 43), "and nothing else is drawn");
    const int arrow_x = b.x0;
    /* the arrow's picture is the same one, moved */
    bool same = true;
    const Box a = box(alone);
    for (int y = 0; y < 44 && same; y++)
        for (int x = 0; x <= a.x1 - a.x0 && same; x++)
            same = abs(alpha(alone, a.x0 + x, y) - alpha(m, arrow_x + x, y)) <= 3;
    expect(same, "the arrow is the same beside a distance");
    const int arrow_end = arrow_x + a.x1 - a.x0;
    expect(!ink(m, arrow_end + 1, 0, arrow_end + 6, 43), "a gap between the arrow and the number");
    const Box km = box(row(turn("right", "12.5 km")));
    expect(km.x1 >= 470 && km.x0 < b.x0, "a longer distance takes more room");
    const Box bare = box(row(turn("right", "450")));
    expect(bare.x1 >= 470 && bare.x0 > b.x0, "a number with no unit is the number");
    /* the digits, 28 px, and the unit, 26 px, are centred on the row's middle */
    int top_digit = 44, bottom_digit = -1, bottom_unit = -1;
    for (int y = 43; y >= 0; y--)
        if (ink(m, arrow_end + 8, y, arrow_end + 40, y))
            top_digit = y;
    for (int y = 0; y < 44; y++) {
        if (ink(m, arrow_end + 8, y, arrow_end + 40, y))
            bottom_digit = y;
        if (ink(m, 462, y, 479, y))
            bottom_unit = y;
    }
    expect(top_digit >= 10 && top_digit <= 14 && top_digit + bottom_digit >= 42 && top_digit + bottom_digit <= 46,
           "the number is 28 px lettering in the row's middle");
    expect(bottom_unit >= bottom_digit - 1 && bottom_unit <= bottom_digit + 1, "its unit on the same line");
}

static void the_street()
{
    const Turn t = turn("right", "450 m", "Example Street");
    const CardImage none = row(turn("right", "450 m")), m = row(t);
    const int group = box(none).x0;
    Box b = box(m);
    expect(b.x0 >= 0 && b.x0 <= 4, "the street starts at the left edge");
    expect(ink(m, 0, 0, 150, 43) && !ink(m, 215, 0, group - 1, 43), "and ends where its name does");
    int top = 44, bottom = -1;
    for (int y = 0; y < 44; y++)
        if (ink(m, 0, y, 200, y)) {
            top = y < top ? y : top;
            bottom = y;
        }
    expect(top + bottom >= 36 && top + bottom <= 54 && bottom - top >= 18 && bottom - top <= 30,
           "its 26 px lettering sits in the row's middle");

    std::string longer;
    for (int i = 0; i < 12; i++)
        longer += "Example Street ";
    const CardImage cut = row(turn("right", "450 m", longer.c_str()));
    expect(box(cut).x0 == b.x0 && ink(cut, group - 60, 0, group - 17, 43), "a long name fills the room it has");
    expect(!ink(cut, group - 15, 0, group - 1, 43), "and is cut short of the arrow");
    /* cut with an ellipsis: three dots low on the line, where the full name has letters */
    int dots = -1;
    for (int x = group - 16; x > group - 60 && dots < 0; x--)
        if (ink(cut, x, 0, x, 43))
            dots = x;
    expect(dots > 0 && !ink(cut, dots - 14, 0, dots, 24) && ink(cut, dots - 14, 25, dots, 33), "with an ellipsis at its end");

    expect(ink(row(turn("right", "450 m", "K\xc3\xb6nigstra\xc3\x9f" "e")), 0, 0, 150, 43), "a name with Latin-1 letters is drawn");
    expect(row(turn("right", "450 m", "\xe5\x8c\x97\xe4\xba\xac\xe8\xb7\xaf")).rgba == none.rgba,
           "a name with a letter the lettering lacks is left out whole");
    expect(row(turn("right", "450 m", "Stra\xff\xfe")).rgba == none.rgba, "so is one that is not UTF-8");
    expect(row(turn("right", "450 m", "   ")).rgba == none.rgba, "and blanks are no name");

    const CardImage narrow = row(turn("right", "450 m", "Example Street"), 1.0f, 160, 44);
    expect(box(narrow).x0 > 20, "no room for a name: the arrow and the distance only");
    const CardImage tiny = row(turn("right", "450 m", "Example Street"), 1.0f, 100, 44);
    const Box tb = box(tiny);
    expect(tb.x0 >= 64 && tb.x1 <= 99, "no room for the distance either: the arrow only");
}

static Turn marked(const char *arrow, const char *dist, const char *road, const char *marks)
{
    Turn t = turn(arrow, dist, road);
    t.marks = marks;
    return t;
}

/* The rightmost column with ink in x0..x1, or -1. */
static int last_ink(const CardImage &m, int x0, int x1)
{
    for (int x = x1; x >= x0; x--)
        if (ink(m, x, 0, x, (int)m.h - 1))
            return x;
    return -1;
}

/* The marks before the road at 100 %: from the left edge, centred on the
 * row's middle, 6 apart, the road 10 after the last. A shield is 28 high
 * (an Interstate's, a US route's 28 wide for a number of two digits, 35 for
 * three; a state route's box too); the exit is a box 26 high, a white
 * outline 1.5 px wide, its number and a 16 px arrow inside. */
static void the_marks()
{
    const CardImage i95 = row(marked("right", "450 m", "", "i:95"));
    int red, blue, white, black, other;
    colours(i95, 0, 27, 191, 32, 51, &red, &other);
    colours(i95, 0, 27, 0, 63, 135, &blue, &other);
    colours(i95, 0, 27, 255, 255, 255, &white, &other);
    expect(red > 40 && blue > 200 && white > 30, "an Interstate: its red and blue shield, its number and edge white");
    expect(ink(i95, 0, 8, 27, 35) && !ink(i95, 0, 0, 300, 7) && !ink(i95, 0, 36, 300, 43) && !ink(i95, 28, 0, 300, 43),
           "28 high in the row's middle, 28 wide at the left edge");
    const CardImage i495 = row(marked("right", "450 m", "", "i:495"));
    expect(ink(i495, 28, 8, 34, 35) && !ink(i495, 35, 0, 300, 43), "a number of three digits: the wider shield, 35");

    const CardImage us = row(marked("right", "450 m", "", "us:1"));
    colours(us, 0, 27, 255, 255, 255, &white, &other);
    colours(us, 0, 27, 0, 0, 0, &black, &other);
    expect(white > 250 && black > 40 && !ink(us, 28, 0, 300, 43), "a US route: its white badge, the edge and number black");
    const CardImage state = row(marked("right", "450 m", "", "state:128"));
    colours(state, 0, 34, 255, 255, 255, &white, &other);
    colours(state, 0, 34, 0, 0, 0, &black, &other);
    expect(white > 400 && black > 60 && ink(state, 0, 8, 34, 35) && !ink(state, 35, 0, 300, 43) && !ink(state, 0, 0, 300, 7),
           "a state route: a white box with a black edge, 35 wide for three digits");

    /* the exit: its box from the left edge, rows 9..34 */
    const CardImage exit = row(marked("offramp_right", "0.3 mi", "", "exit:23B"));
    const int right = last_ink(exit, 0, 300);
    bool edges = right > 40 && right < 80;
    for (int y = 12; y <= 31 && edges; y++)
        edges = alpha(exit, 0, y) >= 250 && px(exit, 0, y)[0] == 255 && alpha(exit, right, y) >= 250 && px(exit, right, y)[2] == 255;
    expect(edges, "the exit: a box with white sides, from the left edge");
    expect(!ink(exit, 0, 0, 300, 8) && !ink(exit, 0, 35, 300, 43) && ink(exit, 4, 9, right - 4, 9) && ink(exit, 4, 34, right - 4, 34),
           "26 high in the row's middle, its top and bottom white");
    expect(!ink(exit, 3, 12, 4, 31), "an outline only: nothing inside it before the number");
    expect(ink(exit, 6, 14, right - 20, 29), "its number inside, from 6 in");
    /* the arrow, 16 square, 3 in from the box's right side */
    const int a = right - 18, top = 14;
    expect(ink(exit, a, top, a + 15, top + 15) && ink(exit, a + 11, top + 8, a + 11, top + 8) && !ink(exit, a + 4, top + 8, a + 4, top + 8),
           "then its arrow, upright on the right: up and to the right, off a right exit");
    const CardImage exit_left = row(marked("offramp_left", "0.3 mi", "", "exit:23B"));
    bool same = true;
    for (int y = 0; y < 44 && same; y++)
        for (int x = 0; x <= right && same; x++)
            same = (x >= a && x <= a + 15) || !memcmp(px(exit, x, y), px(exit_left, x, y), 4);
    expect(same && mirrored(exit_left, exit, a, a + 15), "off a left exit the arrow points up and to the left, the box the same");

    /* the road after the marks */
    const char *both = "exit:23B,i:95";
    const CardImage marks = row(marked("offramp_right", "0.3 mi", "", both));
    const CardImage road = row(marked("offramp_right", "0.3 mi", "I-95 N toward Waltham", both));
    const int end = last_ink(marks, 0, 300);
    colours(marks, end - 27, end, 0, 63, 135, &blue, &other);
    expect(blue > 200 && end - 27 == right + 7 && !ink(marks, right + 1, 0, right + 6, 43), "the exit, then the shield 6 after it");
    same = true;
    for (int y = 0; y < 44 && same; y++)
        for (int x = 0; x <= end && same; x++)
            same = !memcmp(px(marks, x, y), px(road, x, y), 4);
    expect(same && ink(road, end + 100, 0, end + 200, 43), "the marks as with no road, the road's text kept after them");
    /* the shield's right side is at end + 1: the road's text 10 after it, as it is with no marks */
    const CardImage plain = row(turn("offramp_right", "0.3 mi", "Waltham")), after = row(marked("offramp_right", "0.3 mi", "Waltham", both));
    bool moved = ink(plain, 0, 0, 150, 43);
    for (int y = 0; y < 44 && moved; y++)
        for (int x = 0; x <= 150 && moved; x++)
            moved = !memcmp(px(plain, x, y), px(after, x + end + 11, y), 4) && (x > end || !ink(after, end + 1, y, end + 10, y));
    expect(moved, "the road 10 after the last mark");
    const int group = box(row(turn("offramp_right", "0.3 mi"))).x0;

    /* what has no room is left out */
    expect(row(marked("right", "", "", both), 1.0f, 92, 44).rgba == row(marked("right", "", "", "i:95"), 1.0f, 92, 44).rgba,
           "no room for the exit: left out, the shield after it drawn");
    expect(row(marked("right", "450 m", "Example Street", both), 1.0f, 160, 44).rgba == row(turn("right", "450 m"), 1.0f, 160, 44).rgba,
           "no room for any mark: the arrow and the distance only");
    std::string longer;
    for (int i = 0; i < 12; i++)
        longer += "Example Street ";
    const CardImage cut = row(marked("offramp_right", "0.3 mi", longer.c_str(), both));
    expect(ink(cut, group - 60, 0, group - 17, 43) && !ink(cut, group - 15, 0, group - 1, 43),
           "a long road after the marks: cut short of the arrow");

    /* what this build cannot draw is left out, the rest kept */
    expect(row(marked("offramp_right", "0.3 mi", "", "zz:1,exit:23B,shield:5,i:95,i")).rgba == marks.rgba,
           "a kind this build does not know is left out");
    expect(row(marked("offramp_right", "0.3 mi", "", "exit:23B,us:x1,state:12345678,i:,i:9 5,exit:23b,i:9\xc3\xa9,i:95")).rgba ==
               marks.rgba,
           "so is a label not of 1-7 digits, capitals and hyphens");
    expect(row(marked("offramp_right", "0.3 mi", "", "zz:1,us:")).rgba == row(turn("offramp_right", "0.3 mi")).rgba,
           "none it can draw: the row as with no marks");

    const CardImage big = row(marked("right", "", "", "i:95"), 1.5f, 720, 66);
    expect(ink(big, 0, 12, 41, 53) && !ink(big, 0, 0, 400, 11) && !ink(big, 0, 54, 400, 65) && !ink(big, 42, 0, 400, 65),
           "at one and a half: a shield 42 high and wide");
}

static void its_size()
{
    const Box full = box(row(turn("right"))), half = box(row(turn("right"), 0.5f, 480, 22));
    const int fw = full.x1 - full.x0 + 1, hw = half.x1 - half.x0 + 1;
    expect(hw * 2 >= fw - 3 && hw * 2 <= fw + 3 && half.x1 >= 474, "at half size the arrow is half as large, still at the right end");
    const Box big = box(row(turn("right", "450 m", "Example Street"), 1.5f, 720, 66));
    expect(big.x0 <= 6 && big.x1 >= 705 && big.y1 <= 65, "at one and a half the row fills its larger picture");
    const CardImage odd = row(turn("right", "450 m", "Example Street"), 1.0f, 479, 45);
    expect(odd.rgba.size() == 479u * 45 * 4 && box(odd).x1 >= 469, "any picture size draws");
}

/* Lanes 36 wide at the right end of 218, a dashed line before each and after the last. */
static void the_lanes()
{
    CardImage m = lanes("");
    expect(m.w == 218 && m.h == 36 && m.rgba.size() == 218u * 36 * 4 && !ink(m, 0, 0, 217, 35), "no lanes: nothing drawn");

    m = lanes("s*,s*,r");
    expect(!ink(m, 0, 0, 106, 35) && ink(m, 108, 0, 217, 35), "three lanes take the three places at the right end");
    int same, other;
    colours(m, 118, 136, 255, 255, 255, &same, &other);
    expect(same > 25 && other == 0, "a lane to take is white");
    colours(m, 154, 172, 255, 255, 255, &same, &other);
    expect(same > 25 && other == 0, "the second one too");
    colours(m, 190, 208, 107, 112, 117, &same, &other);
    expect(same > 25 && other == 0, "a lane not to take is grey");
    expect(ink(m, 108, 4, 110, 32) && ink(m, 144, 4, 146, 32) && ink(m, 216, 4, 217, 32), "lines between the lanes and at both ends");
    colours(m, 144, 146, 107, 112, 117, &same, &other);
    expect(same > 10 && other == 0, "the lines are grey");

    m = lanes("s+r*");
    int white, grey;
    colours(m, 183, 215, 255, 255, 255, &white, &other);
    colours(m, 183, 215, 107, 112, 117, &grey, &other);
    expect(white > 25 && grey > 10, "a lane of two arrows: both drawn, the one to take white, the other grey");
    expect(m.rgba != lanes("r*").rgba && m.rgba != lanes("s+r").rgba && m.rgba != lanes("s*+r").rgba,
           "and not the same as the right arrow alone, nor the lane with none or the other to take");

    /* a lane's place is 181..216, centred on x 199; its lines are left out */
    const struct {
        const char *left, *right;
    } pairs[] = {{"l", "r"}, {"sl*", "sr*"}, {"hl", "hr"}, {"ul", "ur"}, {"l+ul*", "r+ur*"}, {"l*+s", "s+r*"}, {"l*+r", "l+r*"}};
    bool mirrors = true;
    for (const auto &p : pairs)
        mirrors = mirrors && mirrored(lanes(p.left), lanes(p.right), 182, 215);
    expect(mirrors, "left lanes are the right ones mirrored, a left U-turn too");
    const char *codes[] = {"s", "l", "r", "sl", "sr", "hl", "hr", "ul", "ur", "s+r", "s+r*", "s*+r", "l+s+r", "-"};
    std::vector<CardImage> all;
    bool differ = true;
    for (const char *c : codes) {
        all.push_back(lanes(c));
        for (size_t i = 0; i + 1 < all.size(); i++)
            differ = differ && all[i].rgba != all.back().rgba;
    }
    expect(differ, "every lane is its own picture");
    expect(!ink(all.back(), 184, 0, 214, 35) && ink(all.back(), 216, 4, 217, 32), "a lane with no arrow is an empty place between its lines");
    expect(lanes("zz").rgba == all.back().rgba, "so is an arrow this build does not know");

    /* Mapbox's strokes end square at both ends: a turning lane's stem, a
     * line started at the bottom, stops where the straight one's does */
    const char *stems[] = {"r*", "l*", "sr*", "hr*", "ur*"};
    bool square = !ink(lanes("s*"), 182, 33, 215, 35);
    for (const char *s : stems)
        square = square && !ink(lanes(s), 182, 33, 215, 35);
    expect(square, "a stem's foot is square, not rounded below the straight one's");

    m = lanes("s,s,s,s,s,s,r*,r*");
    expect(ink(m, 0, 4, 3, 32) && lanes("s,s,s,s,s,s").rgba == m.rgba, "more than six lanes: the first six");
    const Box half = box(lanes("s*,r", 0.5f, 109, 18));
    expect(half.x0 >= 109 - 38 && half.x0 <= 109 - 36 && half.x1 >= 107, "at half size two lanes are 18 wide each");
}

static Eta trip(const char *arrival, const char *left, const char *left_unit, const char *dist, const char *dist_unit,
                const char *traffic = "green")
{
    Eta e;
    e.arrival = arrival;
    e.left = left;
    e.left_unit = left_unit;
    e.dist = dist;
    e.dist_unit = dist_unit;
    e.traffic = traffic;
    return e;
}

static CardImage arrival(const Eta &e, float scale = 1.0f, unsigned w = 285, unsigned h = 52)
{
    CardImage m;
    draw_card_eta(e, scale, w, h, &m);
    return m;
}

/* Lettering, not its black edge. */
static bool lit(const CardImage &m, int x, int y)
{
    const uint8_t *p = px(m, x, y);
    return p[3] > 24 && (p[0] > 60 || p[1] > 60 || p[2] > 60);
}

/* The columns of lettering, left to right: runs of x with lettering, less
 * than 12 apart within one. */
static std::vector<std::pair<int, int>> columns(const CardImage &m)
{
    std::vector<std::pair<int, int>> runs;
    for (int x = 0; x < (int)m.w; x++) {
        bool any = false;
        for (int y = 0; y < (int)m.h && !any; y++)
            any = lit(m, x, y);
        if (!any)
            continue;
        if (!runs.empty() && x - runs.back().second < 12)
            runs.back().second = x;
        else
            runs.push_back({x, x});
    }
    return runs;
}

/* In x0..x1, y0..y1: the solid lettering pixels that are `c` (within 1),
 * and those that are not c nor a shade of it over the black edge. */
static void shades(const CardImage &m, int x0, int y0, int x1, int y1, int r, int g, int b, int *full, int *other)
{
    *full = *other = 0;
    const int top = r > g ? (r > b ? r : b) : (g > b ? g : b);
    for (int y = y0; y <= y1; y++)
        for (int x = x0; x <= x1; x++) {
            const uint8_t *p = px(m, x, y);
            if (p[3] < 250 || !lit(m, x, y))
                continue;
            if (abs(p[0] - r) <= 1 && abs(p[1] - g) <= 1 && abs(p[2] - b) <= 1) {
                (*full)++;
                continue;
            }
            const float k = (p[0] > p[1] ? (p[0] > p[2] ? p[0] : p[2]) : (p[1] > p[2] ? p[1] : p[2])) / (float)top;
            if (abs(p[0] - (int)(r * k + 0.5f)) > 6 || abs(p[1] - (int)(g * k + 0.5f)) > 6 || abs(p[2] - (int)(b * k + 0.5f)) > 6)
                (*other)++;
        }
}

/* The lowest row with lettering in x0..x1, y0..y1. */
static int bottom_row(const CardImage &m, int x0, int x1, int y0, int y1)
{
    int bottom = -1;
    for (int y = y0; y <= y1; y++)
        for (int x = x0; x <= x1; x++)
            if (lit(m, x, y))
                bottom = y;
    return bottom;
}

/* Lettering wholly covering its pixel: white, green or the labels' grey. */
static bool core(const CardImage &m, int x, int y)
{
    static const int kFull[][3] = {{255, 255, 255}, {48, 209, 88}, {152, 152, 159}};
    const uint8_t *p = px(m, x, y);
    for (const auto &c : kFull)
        if (p[3] >= 250 && abs(p[0] - c[0]) <= 1 && abs(p[1] - c[1]) <= 1 && abs(p[2] - c[2]) <= 1)
            return true;
    return false;
}

/* Every pixel lettering wholly covers has solid ink d pixels from it each
 * way (lettering or its black edge), and no ink is more than `far` from
 * lettering. */
static bool edged(const CardImage &m, int d, int far)
{
    for (int y = 0; y < (int)m.h; y++)
        for (int x = 0; x < (int)m.w; x++) {
            if (core(m, x, y)) {
                const int at[4][2] = {{x - d, y}, {x + d, y}, {x, y - d}, {x, y + d}};
                for (const auto &a : at)
                    if (a[0] < 0 || a[1] < 0 || a[0] >= (int)m.w || a[1] >= (int)m.h || px(m, a[0], a[1])[3] < 250)
                        return false;
            }
            if (alpha(m, x, y) > 24) {
                bool near = false;
                for (int v = y - far; v <= y + far && !near; v++)
                    for (int u = x - far; u <= x + far && !near; u++)
                        near = u >= 0 && v >= 0 && u < (int)m.w && v < (int)m.h && lit(m, u, v);
                if (!near)
                    return false;
            }
        }
    return true;
}

/* The arrival at 100 %: a picture 285x52, its block 277x44 4 px in from
 * each side; three columns from the right edge, 26 apart, each a value (28 px
 * digits, its baseline 22 below the block's top: y 26) over a label (16 px,
 * its baseline at 42: y 46), centred on the wider of the two; a 4 px black
 * edge under all the lettering. */
static void the_arrival()
{
    CardImage m = arrival(Eta());
    expect(m.w == 285 && m.h == 52 && m.rgba.size() == 285u * 52 * 4 && !ink(m, 0, 0, 284, 51), "no trip: nothing drawn");

    const Eta full = trip("17:42", "23", "min", "8.8", "km");
    m = arrival(full);
    const std::vector<std::pair<int, int>> cols = columns(m);
    expect(cols.size() == 3, "a trip: three columns, the arrival, the time left and the distance");
    if (cols.size() != 3)
        return;
    expect(cols[2].second >= 276 && cols[2].second <= 281 && box(m).x1 <= 284, "the last ends at the block's right edge");
    expect(cols[1].first - cols[0].second - 1 >= 26 && cols[1].first - cols[0].second - 1 <= 32 &&
               cols[2].first - cols[1].second - 1 >= 26 && cols[2].first - cols[1].second - 1 <= 32,
           "the columns 26 apart");
    int full_px, other;
    shades(m, cols[0].first, 0, cols[0].second, 29, 255, 255, 255, &full_px, &other);
    expect(full_px > 60 && other == 0, "the arrival's value white");
    shades(m, cols[1].first, 0, cols[1].second, 29, 48, 209, 88, &full_px, &other);
    expect(full_px > 30 && other == 0, "the time left in the traffic's colour, green");
    shades(m, cols[2].first, 0, cols[2].second, 29, 255, 255, 255, &full_px, &other);
    expect(full_px > 30 && other == 0, "the distance white");
    bool grey = true;
    for (const auto &c : cols) {
        shades(m, c.first, 31, c.second, 51, 152, 152, 159, &full_px, &other);
        grey = grey && full_px > 4 && other == 0;
    }
    expect(grey, "each label grey");
    const int value_bottom = bottom_row(m, cols[0].first, cols[0].second, 0, 29);
    const int label_bottom = bottom_row(m, cols[0].first, cols[0].second, 31, 51);
    /* the lowest row of lettering within a pixel of its baseline (bold digits reach a little below it) */
    expect(value_bottom >= 25 && value_bottom <= 27 && !ink(m, 0, 0, 284, 0), "the values on their baseline, 22 below the block's top");
    expect(label_bottom >= 45 && label_bottom <= 47, "the labels on theirs, at 42");
    const Box value = [&] {
        Box b;
        for (int y = 0; y <= 29; y++)
            for (int x = cols[0].first; x <= cols[0].second; x++)
                if (lit(m, x, y)) {
                    b.x0 = x < b.x0 ? x : b.x0;
                    b.x1 = x > b.x1 ? x : b.x1;
                }
        return b;
    }();
    Box label;
    for (int y = 31; y <= 51; y++)
        for (int x = cols[0].first; x <= cols[0].second; x++)
            if (lit(m, x, y)) {
                label.x0 = x < label.x0 ? x : label.x0;
                label.x1 = x > label.x1 ? x : label.x1;
            }
    expect(label.x1 - label.x0 < value.x1 - value.x0 - 10 && abs((label.x0 + label.x1) - (value.x0 + value.x1)) <= 4,
           "\"arrival\" centred under its wider value");
    int black = 0;
    for (int y = 0; y < 52; y++)
        for (int x = 0; x < 285; x++)
            black += alpha(m, x, y) >= 250 && px(m, x, y)[0] <= 4 && px(m, x, y)[1] <= 4 && px(m, x, y)[2] <= 4;
    expect(black > 1000 && edged(m, 3, 6), "a black edge 4 px around all the lettering, and no further");

    /* a column whose value is empty is left out; the others stay where they are */
    const CardImage no_arrival = arrival(trip("", "23", "min", "8.8", "km"));
    bool same = columns(no_arrival).size() == 2 && !ink(no_arrival, 0, 0, cols[1].first - 6, 51);
    for (int y = 0; y < 52 && same; y++)
        for (int x = cols[1].first - 5; x < 285 && same; x++)
            same = !memcmp(px(no_arrival, x, y), px(m, x, y), 4);
    expect(same, "no arrival: the time left and the distance as they were, nothing left of them");
    const CardImage no_left = arrival(trip("17:42", "", "min", "8.8", "km"));
    shades(no_left, 0, 0, 284, 51, 48, 209, 88, &full_px, &other);
    expect(columns(no_left).size() == 2 && full_px == 0, "no time left: no green column");
    const CardImage no_dist = arrival(trip("17:42", "23", "min", "", "km"));
    const std::vector<std::pair<int, int>> two = columns(no_dist);
    shades(no_dist, two.empty() ? 0 : two.back().first, 0, 284, 29, 48, 209, 88, &full_px, &other);
    expect(two.size() == 2 && two.back().second >= 270 && full_px > 30, "no distance: the time left at the right edge");
    expect(!ink(arrival(trip("", "", "min", "", "km")), 0, 0, 284, 51), "no value at all: nothing drawn");
    const CardImage hours = arrival(trip("19:05", "1:05", "hr", "112", "km"));
    expect(columns(hours).size() == 3, "an hour or more: the time left with its colon, in hours");

    /* the traffic's colour */
    const struct {
        const char *name;
        int r, g, b;
    } colours_of[] = {{"green", 48, 209, 88}, {"yellow", 255, 159, 10}, {"red", 255, 69, 58}};
    bool coloured = true;
    for (const auto &c : colours_of) {
        shades(arrival(trip("17:42", "23", "min", "8.8", "km", c.name)), cols[1].first, 0, cols[1].second, 29, c.r, c.g, c.b,
               &full_px, &other);
        coloured = coloured && full_px > 30 && other == 0;
    }
    expect(coloured, "the time left green, yellow or red as the traffic is");
    expect(arrival(trip("17:42", "23", "min", "8.8", "km", "")).rgba == m.rgba &&
               arrival(trip("17:42", "23", "min", "8.8", "km", "purple")).rgba == m.rgba,
           "no traffic, or one this build does not know: green");

    /* never drawn in part */
    expect(columns(arrival(trip("17h42", "23", "min", "8.8", "km"))).size() == 2, "a value with a character the digits lack: its column left out");
    expect(columns(arrival(trip("17:42", "23", "\xe5\x88\x86", "8.8", "km"))).size() == 2,
           "a label with a letter the lettering lacks: its column left out");
    const CardImage narrow = arrival(full, 1.0f, 160, 52);
    const std::vector<std::pair<int, int>> fit = columns(narrow);
    shades(narrow, fit.empty() ? 0 : fit.front().first, 0, fit.empty() ? 0 : fit.front().second, 29, 48, 209, 88, &full_px, &other);
    expect(fit.size() == 2 && full_px > 30, "no room for all three: the arrival left out first");

    /* its size */
    const CardImage big = arrival(full, 1.5f, 428, 78);
    const std::vector<std::pair<int, int>> big_cols = columns(big);
    expect(big_cols.size() == 3 && big_cols.back().second >= 416 && big_cols.back().second <= 421, "one and a half: the columns end 6 in");
    const int big_value = big_cols.empty() ? -1 : bottom_row(big, big_cols[0].first, big_cols[0].second, 0, 44);
    const int big_label = big_cols.empty() ? -1 : bottom_row(big, big_cols[0].first, big_cols[0].second, 46, 77);
    expect(big_value >= 38 && big_value <= 40 && big_label >= 68 && big_label <= 70, "its baselines at 6 + 33 and 6 + 63");
    expect(edged(big, 5, 8), "and its black edge 6 px");
}

int main()
{
    the_row();
    the_distance();
    the_street();
    the_marks();
    its_size();
    the_lanes();
    the_arrival();
    if (failures)
        return 1;
    printf("card_draw_test: ok\n");
    return 0;
}
