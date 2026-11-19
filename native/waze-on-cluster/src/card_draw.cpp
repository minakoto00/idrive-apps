// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 minakoto
#include "card_draw.h"

#include <algorithm>
#include <cmath>

#include "hud_card_font.h"
#include "card_pick.h"
#include "card_raster.h"
#include "card_shapes.h"

namespace woc {

namespace {

using card::Pt;

struct Colour {
    uint8_t r, g, b;
};
const Colour kWhite{255, 255, 255}, kBlack{0, 0, 0};
const Colour kRoadGrey{141, 147, 153};   /* a road not taken, a roundabout's ring */
const Colour kLaneGrey{107, 112, 117};   /* an arrow not to take in a lane, the lines between lanes */
const Colour kLabelGrey{152, 152, 159};  /* the arrival's labels */
/* the time left by the traffic: Apple's system green, orange and red */
const Colour kGreen{48, 209, 88}, kYellow{255, 159, 10}, kRed{255, 69, 58};

/* The design's measures at 100 %, in pixels. */
const float kTextPx = 26, kDigitPx = 28, kArrowPx = 36, kArrowGap = 10, kUnitGap = 8, kNameGap = 16;
/* Noto Sans's capital height, of its size: lettering is centred by it. */
const float kCapHeight = 0.714f;
const float kLaneLine = 2, kLaneLineTop = 2, kLaneLineBottom = 34, kDash = 8, kDashGap = 6;
/* The arrival's labels' size, and the baselines of its values and labels
 * below its block's top. */
const float kLabelPx = 16, kEtaValueBase = 22, kEtaLabelBase = 42;
/* The marks before the road: a shield's height; the exit box's height, its
 * outline's width and corner, its number's size, its arrow's square, and
 * the room in it before the number, between the number and the arrow and
 * after the arrow; the gap between marks, and after the last. */
const float kShieldPx = 28, kExitH = 26, kExitLine = 1.5f, kExitCorner = 2, kExitTextPx = 18, kExitArrow = 16;
const float kExitLeft = 6, kExitArrowGap = 2, kExitRight = 3, kMarkGap = 6, kMarksGap = 10;
const size_t kMarkLabelMax = 7;

float clamp01(float v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

/* A picture being drawn: coverage painted over what is there. */
class Canvas {
public:
    Canvas(unsigned w, unsigned h, CardImage *out) : w_((int)w), h_((int)h), out_(out)
    {
        out->w = w;
        out->h = h;
        out->rgba.assign((size_t)w * h * 4, 0);
    }
    int w() const { return w_; }
    int h() const { return h_; }

    void paint(int x, int y, float cover, Colour c)
    {
        if (x < 0 || y < 0 || x >= w_ || y >= h_ || cover <= 0)
            return;
        uint8_t *p = &out_->rgba[((size_t)y * w_ + x) * 4];
        const float a = clamp01(cover), under = p[3] / 255.0f * (1 - a), all = a + under;
        p[0] = (uint8_t)((c.r * a + p[0] * under) / all + 0.5f);
        p[1] = (uint8_t)((c.g * a + p[1] * under) / all + 0.5f);
        p[2] = (uint8_t)((c.b * a + p[2] * under) / all + 0.5f);
        p[3] = (uint8_t)(all * 255 + 0.5f);
    }

private:
    int w_, h_;
    CardImage *out_;
};

float distance(Pt p, Pt a, Pt b)
{
    const float vx = b.x - a.x, vy = b.y - a.y, len2 = vx * vx + vy * vy;
    const float t = len2 > 0 ? clamp01(((p.x - a.x) * vx + (p.y - a.y) * vy) / len2) : 0;
    return std::hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy));
}

/* How much of the pixel at p a line covers. */
float line_cover(const card::Line &l, Pt p)
{
    float d = std::hypot(p.x - l.pts[0].x, p.y - l.pts[0].y);
    for (size_t i = 1; i < l.pts.size(); i++)
        d = std::min(d, distance(p, l.pts[i - 1], l.pts[i]));
    float cover = clamp01(l.width / 2 - d + 0.5f);
    if (l.flat && l.pts.size() > 1 && cover > 0) {
        /* nothing behind the start, seen along the first piece */
        const float vx = l.pts[1].x - l.pts[0].x, vy = l.pts[1].y - l.pts[0].y, len = std::hypot(vx, vy);
        if (len > 0)
            cover *= clamp01(((p.x - l.pts[0].x) * vx + (p.y - l.pts[0].y) * vy) / len + 0.5f);
    }
    return cover;
}

/* How much of the pixel at p a triangle covers. */
float head_cover(const card::Head &h, Pt p)
{
    const Pt v[3] = {h.a, h.b, h.c};
    const float turn = (v[1].x - v[0].x) * (v[2].y - v[0].y) - (v[1].y - v[0].y) * (v[2].x - v[0].x);
    float inside = 1e9f;
    for (int i = 0; i < 3; i++) {
        const Pt a = v[i], b = v[(i + 1) % 3];
        const float ex = b.x - a.x, ey = b.y - a.y, len = std::hypot(ex, ey);
        if (len <= 0)
            return 0;
        const float side = (ex * (p.y - a.y) - ey * (p.x - a.x)) / len;
        inside = std::min(inside, turn >= 0 ? side : -side);
    }
    return clamp01(inside + 0.5f);
}

/* A shape of `unit` pixels a box unit, its box's top-left at (ox, oy). */
card::Shape placed(card::Shape s, float ox, float oy, float unit)
{
    const auto at = [&](Pt p) { return Pt{ox + p.x * unit, oy + p.y * unit}; };
    for (card::Line &l : s.lines) {
        for (Pt &p : l.pts)
            p = at(p);
        l.width *= unit;
    }
    for (card::Head &h : s.heads)
        h = card::Head{at(h.a), at(h.b), at(h.c)};
    return s;
}

/* Paints a placed shape within the box of its pixels: its grey lines, then
 * its other lines and heads as one piece in `colour`. */
void paint_shape(Canvas *c, const card::Shape &s, int x0, int y0, int x1, int y1, Colour colour, Colour grey)
{
    for (int y = std::max(0, y0); y < std::min(c->h(), y1); y++) {
        for (int x = std::max(0, x0); x < std::min(c->w(), x1); x++) {
            const Pt p{x + 0.5f, y + 0.5f};
            float dim = 0, lit = 0;
            for (const card::Line &l : s.lines)
                (l.dim ? dim : lit) = std::max(l.dim ? dim : lit, line_cover(l, p));
            for (const card::Head &h : s.heads)
                lit = std::max(lit, head_cover(h, p));
            c->paint(x, y, dim, grey);
            c->paint(x, y, lit, colour);
        }
    }
}

/* An icon (card_icons.h) `size` pixels high, its top left at (x, y): each
 * path in turn, in its colour or `grey`, cut at its box's edges as Mapbox's
 * own views cut them (a stem drawn past its box's foot). */
void paint_icon(Canvas *c, const card::Pick &pick, float x, float y, float size, Colour grey)
{
    const float unit = size / pick.icon->h, w = pick.icon->w * unit;
    const auto inside = [&](int px, int py) { return px + 0.5f >= x && px + 0.5f < x + w && py + 0.5f >= y && py + 0.5f < y + size; };
    card::IconPlace at;
    at.x = x;
    at.y = y;
    at.unit = unit;
    at.mirror = pick.mirror;
    card::Cover cover;
    for (uint32_t i = 0; i < pick.icon->size; i++) {
        const card::IconPath &path = card::kIconPaths[pick.icon->at + i];
        const Colour colour = path.grey ? grey : Colour{(uint8_t)(path.rgb >> 16), (uint8_t)(path.rgb >> 8), (uint8_t)path.rgb};
        card::path_cover(*pick.icon, path, at, c->w(), c->h(), &cover);
        for (int py = 0; py < cover.h; py++)
            for (int px = 0; px < cover.w; px++)
                if (inside(cover.x0 + px, cover.y0 + py))
                    c->paint(cover.x0 + px, cover.y0 + py, cover.v[(size_t)py * cover.w + px], colour);
    }
}

/* UTF-8 as characters; false for text that is not UTF-8. */
bool characters(const std::string &text, std::vector<uint32_t> *out)
{
    out->clear();
    for (size_t i = 0; i < text.size();) {
        const uint8_t b = (uint8_t)text[i];
        const int more = b < 0x80 ? 0 : (b & 0xE0) == 0xC0 ? 1 : (b & 0xF0) == 0xE0 ? 2 : (b & 0xF8) == 0xF0 ? 3 : -1;
        if (more < 0 || i + more >= text.size())
            return false;
        uint32_t cp = more == 0 ? b : b & (0x3F >> more);
        for (int k = 1; k <= more; k++) {
            const uint8_t next = (uint8_t)text[i + k];
            if ((next & 0xC0) != 0x80)
                return false;
            cp = (cp << 6) | (next & 0x3F);
        }
        out->push_back(cp);
        i += more + 1;
    }
    return true;
}

/* Every character has a glyph in the font. */
bool lettered(const HudCardFont &f, const std::vector<uint32_t> &text)
{
    return std::all_of(text.begin(), text.end(), [&](uint32_t cp) { return hud_card_glyph(f, cp) != nullptr; });
}

/* The width of lettered text drawn `px` high. */
float text_width(const HudCardFont &f, const std::vector<uint32_t> &text, float px)
{
    float w = 0;
    for (uint32_t cp : text)
        w += hud_card_glyph(f, cp)->advance / 16.0f;
    return w * px / f.px;
}

float glyph_pixel(const HudCardFont &f, const HudCardGlyph &g, int x, int y)
{
    const size_t i = (size_t)y * g.w + x;
    const uint8_t byte = f.pixels[g.off + i / 2];
    return ((i & 1) ? byte & 15 : byte >> 4) / 15.0f;
}

/* One glyph, its pen at (pen, baseline), drawn `k` times its baked size
 * (k <= 1): each pixel is the average of the glyph under it. */
void paint_glyph(Canvas *c, const HudCardFont &f, const HudCardGlyph &g, float pen, float baseline, float k, Colour colour)
{
    const float left = pen + g.left * k, top = baseline - g.top * k;
    const int x1 = (int)std::ceil(left + g.w * k), y1 = (int)std::ceil(top + g.h * k);
    for (int y = (int)std::floor(top); y < y1; y++) {
        const float sy0 = std::max(0.0f, (y - top) / k), sy1 = std::min((float)g.h, (y + 1 - top) / k);
        for (int x = (int)std::floor(left); x < x1; x++) {
            const float sx0 = std::max(0.0f, (x - left) / k), sx1 = std::min((float)g.w, (x + 1 - left) / k);
            float sum = 0;
            for (int sy = (int)sy0; sy < sy1; sy++) {
                const float rows = std::min(sy1, sy + 1.0f) - std::max(sy0, (float)sy);
                for (int sx = (int)sx0; sx < sx1; sx++)
                    sum += glyph_pixel(f, g, sx, sy) * rows * (std::min(sx1, sx + 1.0f) - std::max(sx0, (float)sx));
            }
            c->paint(x, y, sum * k * k, colour);
        }
    }
}

void paint_text(Canvas *c, const HudCardFont &f, const std::vector<uint32_t> &text, float x, float baseline, float px,
                Colour colour)
{
    const float k = px / f.px;
    for (uint32_t cp : text) {
        const HudCardGlyph *g = hud_card_glyph(f, cp);
        if (g->w && g->h)
            paint_glyph(c, f, *g, x, baseline, k, colour);
        x += g->advance / 16.0f * k;
    }
}

/* The baseline of lettering `px` high centred on y. */
float centred_baseline(float y, float px) { return y + kCapHeight * px / 2; }

/* The street's name to fit `room` pixels: whole, cut with an ellipsis, or
 * none (no room, no name, or a letter the lettering lacks). */
std::vector<uint32_t> fitted_name(const std::string &road, float px, float room)
{
    std::vector<uint32_t> name;
    if (!characters(road, &name) || !lettered(kCardText, name))
        return {};
    while (!name.empty() && name.back() == ' ')
        name.pop_back();
    if (name.empty() || room < 2 * px)
        return {};
    if (text_width(kCardText, name, px) <= room)
        return name;
    const uint32_t ellipsis = 0x2026;
    if (!hud_card_glyph(kCardText, ellipsis))
        return {};
    do {
        name.pop_back();
        while (!name.empty() && name.back() == ' ')
            name.pop_back();
        name.push_back(ellipsis);
        if (text_width(kCardText, name, px) <= room)
            return name;
        name.pop_back();
    } while (!name.empty());
    return {};
}

/* Black under the lettering (`letters`, drawn alone on a picture the size
 * of c's) and as far as r pixels around it: each pixel as covered as the
 * most covered lettering within r of it. */
void paint_edge(Canvas *c, const CardImage &letters, float r)
{
    struct Near {
        int dx, dy;
        float reach;   /* how much of a pixel this far off the edge covers */
    };
    std::vector<Near> disc;
    const int span = (int)std::ceil(r + 0.5f);
    for (int dy = -span; dy <= span; dy++)
        for (int dx = -span; dx <= span; dx++) {
            const float reach = clamp01(r + 0.5f - std::hypot((float)dx, (float)dy));
            if (reach > 0)
                disc.push_back(Near{dx, dy, reach});
        }
    std::sort(disc.begin(), disc.end(), [](const Near &a, const Near &b) { return a.reach > b.reach; });
    const auto cover_at = [&](int x, int y) { return letters.rgba[((size_t)y * letters.w + x) * 4 + 3] / 255.0f; };
    int x0 = c->w(), y0 = c->h(), x1 = -1, y1 = -1;
    for (int y = 0; y < c->h(); y++)
        for (int x = 0; x < c->w(); x++)
            if (cover_at(x, y) > 0) {
                x0 = std::min(x0, x);
                x1 = std::max(x1, x);
                y0 = std::min(y0, y);
                y1 = y;
            }
    for (int y = std::max(0, y0 - span); y <= std::min(c->h() - 1, y1 + span); y++)
        for (int x = std::max(0, x0 - span); x <= std::min(c->w() - 1, x1 + span); x++) {
            float cover = 0;
            for (const Near &n : disc) {
                if (cover >= n.reach)
                    break;   /* none further off covers more */
                const int u = x + n.dx, v = y + n.dy;
                if (u >= 0 && v >= 0 && u < c->w() && v < c->h())
                    cover = std::max(cover, std::min(cover_at(u, v), n.reach));
            }
            c->paint(x, y, cover, kBlack);
        }
}

Colour traffic_colour(const std::string &traffic) { return traffic == "yellow" ? kYellow : traffic == "red" ? kRed : kGreen; }

/* The distance as its number and its unit ("450", "m"); both empty when
 * either has a character its lettering lacks. */
void distance_parts(const std::string &dist, std::vector<uint32_t> *number, std::vector<uint32_t> *unit)
{
    const size_t space = dist.rfind(' ');
    const bool split = space != std::string::npos && space + 1 < dist.size();
    if (!characters(split ? dist.substr(0, space) : dist, number) || !lettered(kCardDigits, *number) ||
        !characters(split ? dist.substr(space + 1) : std::string(), unit) || !lettered(kCardText, *unit)) {
        number->clear();
        unit->clear();
    }
}

/* One character of a mark's label and the lettering it comes from. */
struct Letter {
    const HudCardFont *font;
    const HudCardGlyph *glyph;
};

enum class MarkKind { Exit, Interstate, Us, State };

/* A mark before the road (Turn::marks). */
struct Mark {
    MarkKind kind;
    std::vector<Letter> label;
};

/* How each kind is drawn, in MarkKind's order: its name in Turn::marks; a
 * shield's icon for a label of up to two characters and for a longer one,
 * the label's room in it (units in from each side, of its 20-unit height)
 * and colour. The exit has no icon: it is a box of its own (paint_mark). */
struct MarkLook {
    const char *key;
    const char *icon, *wide_icon;
    float left, right, top, bottom;
    Colour label;
};
const MarkLook kMarkLooks[] = {
    {"exit", nullptr, nullptr, 0, 0, 0, 0, kWhite},
    {"i", "shield_interstate_2", "shield_interstate_3", 4, 4, 6, 5, kWhite},
    {"us", "shield_us_2", "shield_us_3", 3, 3, 4, 5, kBlack},
    {"state", "shield_state_2", "shield_state_3", 3, 3, 3, 3, kBlack},
};
static_assert(sizeof kMarkLooks / sizeof kMarkLooks[0] == (size_t)MarkKind::State + 1, "a look for each kind of mark");

/* A label as lettered, each character from the digits when they have it,
 * else from the text; false for one not 1-7 of 0-9, A-Z and "-", or with a
 * character neither has. */
bool label_letters(const std::string &label, std::vector<Letter> *out)
{
    out->clear();
    if (label.empty() || label.size() > kMarkLabelMax)
        return false;
    for (const char ch : label) {
        if (!((ch >= '0' && ch <= '9') || (ch >= 'A' && ch <= 'Z') || ch == '-'))
            return false;
        const HudCardGlyph *digit = hud_card_glyph(kCardDigits, (uint8_t)ch);
        const Letter l = digit ? Letter{&kCardDigits, digit} : Letter{&kCardText, hud_card_glyph(kCardText, (uint8_t)ch)};
        if (!l.glyph)
            return false;
        out->push_back(l);
    }
    return true;
}

/* Turn::marks ("exit:23B,i:95") as marks, in order. An item of a kind this
 * build does not know, or with a label it cannot draw, is left out. */
std::vector<Mark> parse_marks(const std::string &marks)
{
    std::vector<Mark> out;
    for (size_t at = 0; at < marks.size();) {
        const size_t comma = std::min(marks.find(',', at), marks.size()), colon = marks.find(':', at);
        if (colon < comma)
            for (size_t k = 0; k < sizeof kMarkLooks / sizeof kMarkLooks[0]; k++) {
                Mark m{(MarkKind)k, {}};
                if (marks.compare(at, colon - at, kMarkLooks[k].key) == 0 &&
                    label_letters(marks.substr(colon + 1, comma - colon - 1), &m.label))
                    out.push_back(m);
            }
        at = comma + 1;
    }
    return out;
}

/* A shield's icon: the wider one for a label of three characters or more. */
const card::Icon *shield_icon(const Mark &m)
{
    const MarkLook &look = kMarkLooks[(size_t)m.kind];
    return card::find_icon(m.label.size() > 2 ? look.wide_icon : look.icon);
}

float letters_width(const std::vector<Letter> &text, float px)
{
    float w = 0;
    for (const Letter &l : text)
        w += l.glyph->advance / 16.0f * px / l.font->px;
    return w;
}

void paint_letters(Canvas *c, const std::vector<Letter> &text, float x, float baseline, float px, Colour colour)
{
    for (const Letter &l : text) {
        const float k = px / l.font->px;
        if (l.glyph->w && l.glyph->h)
            paint_glyph(c, *l.font, *l.glyph, x, baseline, k, colour);
        x += l.glyph->advance / 16.0f * k;
    }
}

/* A rectangle's outline through x0..x1, y0..y1 with corners of radius r, as
 * a closed line. */
std::vector<Pt> rounded_outline(float x0, float y0, float x1, float y1, float r)
{
    const float quarter = 1.5707963f;
    const struct {
        float cx, cy;
    } corners[] = {{x1 - r, y0 + r}, {x1 - r, y1 - r}, {x0 + r, y1 - r}, {x0 + r, y0 + r}};
    std::vector<Pt> pts;
    for (int k = 0; k < 4; k++)
        for (int i = 0; i <= 8; i++) {
            const float a = quarter * (k - 1 + i / 8.0f);
            pts.push_back(Pt{corners[k].cx + r * std::cos(a), corners[k].cy + r * std::sin(a)});
        }
    pts.push_back(pts.front());
    return pts;
}

/* The width of a mark at `scale`: a shield's by its icon, the exit's box
 * whole pixels wide. */
float mark_width(const Mark &m, float scale)
{
    if (!kMarkLooks[(size_t)m.kind].icon)
        return std::ceil((kExitLeft + kExitArrowGap + kExitArrow + kExitRight) * scale + letters_width(m.label, kExitTextPx * scale));
    const card::Icon *icon = shield_icon(m);
    return icon->w * kShieldPx * scale / icon->h;
}

/* A mark from x, centred on y = mid. A shield: its icon, its label as large
 * as fits its room (by the capital height and by width), centred. The exit
 * (Google Maps' banner): an outline, the number, then an arrow up and
 * toward the side the turn leaves by. */
void paint_mark(Canvas *c, const Mark &m, float x, float mid, float scale, bool left)
{
    const MarkLook &look = kMarkLooks[(size_t)m.kind];
    const float w = mark_width(m, scale);
    if (!look.icon) {
        const float h = kExitH * scale, line = kExitLine * scale, top = std::floor(mid - h / 2), arrow = kExitArrow * scale;
        card::Shape box;
        box.lines.push_back(card::Line{rounded_outline(x + line / 2, top + line / 2, x + w - line / 2, top + h - line / 2, kExitCorner * scale),
                                       line, false, false});
        paint_shape(c, box, (int)std::floor(x), (int)top, (int)std::ceil(x + w), (int)std::ceil(top + h), kWhite, kWhite);
        paint_letters(c, m.label, x + kExitLeft * scale, centred_baseline(mid, kExitTextPx * scale), kExitTextPx * scale, kWhite);
        paint_icon(c, card::Pick{card::find_icon("exit_arrow"), left}, x + w - (kExitRight * scale + arrow), std::floor(mid - arrow / 2), arrow,
                   kWhite);
        return;
    }
    const card::Icon *icon = shield_icon(m);
    const float h = kShieldPx * scale, top = std::floor(mid - h / 2), unit = h / icon->h;
    paint_icon(c, card::Pick{icon, false}, x, top, h, kWhite);
    const float x0 = x + look.left * unit, x1 = x + w - look.right * unit, y0 = top + look.top * unit, y1 = top + h - look.bottom * unit;
    const float px = std::min((y1 - y0) / kCapHeight, (x1 - x0) / letters_width(m.label, 1));
    paint_letters(c, m.label, (x0 + x1 - letters_width(m.label, px)) / 2, (y0 + y1 + kCapHeight * px) / 2, px, look.label);
}

}  // namespace

void draw_card_row(const Turn &turn, float scale, unsigned w, unsigned h, CardImage *out)
{
    Canvas c(w, h, out);
    if (turn.empty() || !w || !h)
        return;
    const float arrow = std::min({kArrowPx * scale, (float)h, (float)w});
    const float text_px = kTextPx * scale, digit_px = kDigitPx * scale, mid = h / 2.0f;

    std::vector<uint32_t> number, unit;
    distance_parts(turn.dist, &number, &unit);
    const float number_w = number.empty() ? 0 : text_width(kCardDigits, number, digit_px);
    const float unit_w = unit.empty() ? 0 : kUnitGap * scale + text_width(kCardText, unit, text_px);
    float dist_w = number.empty() ? 0 : kArrowGap * scale + number_w + unit_w;
    if (arrow + dist_w > w)
        dist_w = 0;   /* no room: the arrow only */
    /* whole pixels, so the arrow is the same picture wherever it is */
    const float group = std::floor(w - arrow - dist_w), top = std::floor((h - arrow) / 2);

    const card::Pick icon = card::turn_icon(turn);
    if (icon.icon) {
        paint_icon(&c, icon, group, top, arrow, kRoadGrey);
    } else {
        const card::Shape shape = placed(card::turn_shape(turn.arrow), group, top, arrow / card::kTurnBox);
        paint_shape(&c, shape, (int)std::floor(group), 0, (int)std::ceil(group + arrow), (int)h, kWhite, kRoadGrey);
    }
    if (dist_w > 0) {
        const float x = group + arrow + kArrowGap * scale, baseline = centred_baseline(mid, digit_px);
        paint_text(&c, kCardDigits, number, x, baseline, digit_px, kWhite);
        paint_text(&c, kCardText, unit, x + number_w + kUnitGap * scale, baseline, text_px, kWhite);
    }
    /* the marks from the left edge, each only if it has room; the name after them */
    const float room = group - kNameGap * scale;
    const bool left = turn.arrow.size() >= 5 && turn.arrow.compare(turn.arrow.size() - 5, 5, "_left") == 0;
    float next = 0, name_x = 0;
    for (const Mark &m : parse_marks(turn.marks)) {
        const float end = next + mark_width(m, scale);
        if (end > room)
            continue;
        paint_mark(&c, m, next, mid, scale, left);
        next = std::round(end + kMarkGap * scale);
        name_x = std::round(end + kMarksGap * scale);
    }
    const std::vector<uint32_t> name = fitted_name(turn.road, text_px, room - name_x);
    paint_text(&c, kCardText, name, name_x, centred_baseline(mid, text_px), text_px, kWhite);
}

void draw_card_lanes(const std::string &lanes, float scale, unsigned w, unsigned h, CardImage *out)
{
    Canvas c(w, h, out);
    std::vector<std::string> items;
    for (size_t at = 0; at <= lanes.size() && !lanes.empty() && items.size() < kCardLanes;) {
        const size_t comma = std::min(lanes.find(',', at), lanes.size());
        items.push_back(lanes.substr(at, comma - at));
        at = comma + 1;
    }
    if (items.empty() || !w || !h)
        return;
    const float cell = card_detail::kLaneW * scale, line = kLaneLine * scale;
    const float x0 = w - (items.size() * cell + line);
    /* the lines: one before each lane and one after the last */
    for (size_t i = 0; i <= items.size(); i++) {
        const float x = x0 + line / 2 + i * cell;
        card::Shape dashes;
        for (float y = kLaneLineTop; y < kLaneLineBottom; y += kDash + kDashGap)
            dashes.lines.push_back(card::Line{{{x, y * scale}, {x, std::min(y + kDash, kLaneLineBottom) * scale}}, line, true, false});
        /* cut square at both ends: the last pixel row of a dash is its end */
        for (card::Line &d : dashes.lines)
            d.pts[1].y -= line / 2;
        paint_shape(&c, dashes, (int)std::floor(x - line), 0, (int)std::ceil(x + line), (int)h, kLaneGrey, kLaneGrey);
    }
    /* each lane's icon fills its place, the lines at its edges drawn over */
    const float size = std::min(cell, (float)h), top = std::floor((h - size) / 2);
    for (size_t i = 0; i < items.size(); i++) {
        const card::Pick icon = card::lane_icon(items[i]);
        if (icon.icon)
            paint_icon(&c, icon, x0 + line / 2 + i * cell + (cell - size) / 2, top, size, kLaneGrey);
    }
}

void draw_card_eta(const Eta &eta, float scale, unsigned w, unsigned h, CardImage *out)
{
    Canvas c(w, h, out);
    if (eta.empty() || !w || !h)
        return;
    struct Column {
        std::vector<uint32_t> value, label;
        Colour colour;
        float value_w, label_w, w;
    };
    const float value_px = kDigitPx * scale, label_px = kLabelPx * scale;
    std::vector<Column> cols;
    const auto column = [&](const std::string &value, const std::string &label, Colour colour) {
        Column col;
        if (value.empty() || !characters(value, &col.value) || !lettered(kCardDigits, col.value) || !characters(label, &col.label) ||
            !lettered(kCardText, col.label))
            return;
        col.colour = colour;
        col.value_w = text_width(kCardDigits, col.value, value_px);
        col.label_w = text_width(kCardText, col.label, label_px);
        col.w = std::max(col.value_w, col.label_w);
        cols.push_back(col);
    };
    column(eta.arrival, "arrival", kWhite);
    column(eta.left, eta.left_unit, traffic_colour(eta.traffic));
    column(eta.dist, eta.dist_unit, kWhite);

    const float edge = (float)card_detail::scaled(card_detail::kEtaEdge, scale), gap = card_detail::kEtaGap * scale;
    const auto width = [&] {
        float all = -gap;
        for (const Column &col : cols)
            all += col.w + gap;
        return all;
    };
    while (!cols.empty() && width() > w - 2 * edge)
        cols.erase(cols.begin());   /* no room: from the left */

    /* the lettering on a picture of its own, from the right edge; then the edge under it, and it over the edge */
    CardImage letters;
    Canvas lettering(w, h, &letters);
    const float value_base = edge + kEtaValueBase * scale, label_base = edge + kEtaLabelBase * scale;
    float right = w - edge;
    for (auto col = cols.rbegin(); col != cols.rend(); ++col) {
        const float left = right - col->w;
        paint_text(&lettering, kCardDigits, col->value, std::floor(left + (col->w - col->value_w) / 2), value_base, value_px, col->colour);
        paint_text(&lettering, kCardText, col->label, std::floor(left + (col->w - col->label_w) / 2), label_base, label_px, kLabelGrey);
        right = left - gap;
    }
    paint_edge(&c, letters, edge);
    for (unsigned y = 0; y < h; y++)
        for (unsigned x = 0; x < w; x++) {
            const uint8_t *p = &letters.rgba[((size_t)y * w + x) * 4];
            c.paint((int)x, (int)y, p[3] / 255.0f, Colour{p[0], p[1], p[2]});
        }
}

}  // namespace woc
