# Redraws docs/brand/original.jpg (Daniel's logo, 960x960) as vectors. Writes draft.svg (on the
# navy background, at the original's size, for laying over the original), logo.svg (transparent,
# cropped), which is public/logo.svg, and favicon.svg (square, on a rounded navy tile), which is
# public/favicon.svg.
#
# Every number here is a pixel position read off the original: the outlines come from tracing its
# edges, the colors from sampling it. Where the original leaves a gap (around the rope, under the
# stock, at the open end of the ring) the logo is really see-through, not painted navy, so it sits
# on any background.
#
# Run: python3 docs/brand/redraw.py (in a scratch folder), then copy logo.svg and favicon.svg into
# public/. public/apple-touch-icon.png is the favicon's square without the rounded corners, at 180px.
import math

NAVY = '#0b151f'


def fmt(point):
    return f'{point[0]:.1f} {point[1]:.1f}'


def smooth(points):
    """A Catmull-Rom curve through the points, as cubic segments. The pen is already at points[0]."""
    segments = []
    count = len(points)
    for i in range(count - 1):
        before = points[i - 1] if i > 0 else points[i]
        start = points[i]
        end = points[i + 1]
        after = points[i + 2] if i + 2 < count else end
        control_1 = (start[0] + (end[0] - before[0]) / 6, start[1] + (end[1] - before[1]) / 6)
        control_2 = (end[0] - (after[0] - start[0]) / 6, end[1] - (after[1] - start[1]) / 6)
        segments.append(f'C{fmt(control_1)} {fmt(control_2)} {fmt(end)}')
    return ' '.join(segments)


def outline(runs, closed=True):
    """runs is a list of point lists. Each run is one smooth curve; where two runs meet is a corner."""
    d = f'M{fmt(runs[0][0])}'
    for i, run in enumerate(runs):
        if i > 0:
            d += f' L{fmt(run[0])}'
        if len(run) > 1:
            d += ' ' + smooth(run)
    return d + (' Z' if closed else '')


def polygon(points):
    return 'M' + ' L'.join(fmt(point) for point in points) + ' Z'


# ---- The brackets -------------------------------------------------------------------------------
left_bracket = polygon([(297, 373), (129, 467), (129, 498), (297, 593), (297, 547), (186, 483), (297, 419)])
right_bracket = polygon([(657, 373), (825, 467), (825, 497), (657, 593), (657, 546), (770, 483), (657, 419)])

# ---- The ring -----------------------------------------------------------------------------------
# An open ring: it runs from behind the shank, over the top, and stops short of the shank's right
# side with a slanted end.
RING_CENTER = (557.5, 336)
RING_OUTER = 49.5
RING_INNER = 32.5
RING_SHADE = 39.5   # the darker band on the inside of the ring ends here


def on_ring(radius, degrees):
    angle = math.radians(degrees)
    return (RING_CENTER[0] + radius * math.cos(angle), RING_CENTER[1] + radius * math.sin(angle))


def ring_band(inner, outer, open_end_inner, open_end_outer, hidden_end=115):
    """The band between two radii, from the open end (lower right) over the top to behind the shank."""
    return (f'M{fmt(on_ring(inner, open_end_inner))} '
            f'A{inner} {inner} 0 1 0 {fmt(on_ring(inner, hidden_end))} '
            f'L{fmt(on_ring(outer, hidden_end))} '
            f'A{outer} {outer} 0 1 1 {fmt(on_ring(outer, open_end_outer))} Z')


ring = ring_band(RING_INNER, RING_OUTER, 66.5, 80)
ring_shade = ring_band(RING_INNER, RING_SHADE, 66.5, 71)

# ---- The anchor: shank, arms and flukes as one outline -------------------------------------------
# The shank leans 25 degrees, and the stock sits across it at the same 25, so the two are square.
# The original is a hair off square (its shank's two edges lean 24.6 and 26); Daniel asked for a
# true right angle (2026-12-07), so the shank is symmetric about its middle line here.
LEAN = 25
ACROSS = (math.cos(math.radians(LEAN)), math.sin(math.radians(LEAN)))   # along the stock
SHANK_TOP_MIDDLE = (556, 340)
SHANK_TOP_HALF_WIDTH = 20
SHANK_TOP_LEFT = (SHANK_TOP_MIDDLE[0] - SHANK_TOP_HALF_WIDTH * ACROSS[0], SHANK_TOP_MIDDLE[1] - SHANK_TOP_HALF_WIDTH * ACROSS[1])
SHANK_TOP_RIGHT = (SHANK_TOP_MIDDLE[0] + SHANK_TOP_HALF_WIDTH * ACROSS[0], SHANK_TOP_MIDDLE[1] + SHANK_TOP_HALF_WIDTH * ACROSS[1])
SHANK_FOOT_LEFT = (432.5, 550.5)    # where the shank's edges run into the hollows, 23 either side of the middle line
SHANK_FOOT_RIGHT = (471, 576.5)
CROWN_TIP = (391, 694)

anchor = outline([
    [SHANK_TOP_LEFT, SHANK_TOP_RIGHT],
    # down the shank's right edge and round the hollow between the shank and the right arm
    [SHANK_TOP_RIGHT, SHANK_FOOT_RIGHT],
    [SHANK_FOOT_RIGHT, (465, 594), (465, 606), (469, 618), (481, 632), (496, 639), (511, 641), (528, 638), (545, 632), (552, 628)],
    [(552, 628), (536, 617), (528, 608)],                                       # the right fluke's inner barb
    [(528, 608), (552, 606), (573, 599), (592, 589), (610, 575)],               # up the fluke to its tip
    [(610, 575), (610, 599), (606, 619), (599, 637), (591, 650), (578, 664), (572, 668)],  # down its outer edge to the spike
    [(572, 668), (570, 645), (568, 643)],                                       # the spike's inner side
    [(568, 643), (540, 664), (518, 673), (499, 677), (468, 678), (438, 677), (409, 685), CROWN_TIP],  # under the right arm to the crown
    [CROWN_TIP, (384, 671), (375, 654), (360, 634), (337, 610), (323, 588), (315, 564), (311, 530)],  # up the left arm's outer edge
    [(311, 530), (290, 544)],                                                   # the left fluke's outer barb
    [(290, 544), (291, 520), (299, 496), (313, 474), (325, 461), (336, 452)],   # up the fluke to its tip
    [(336, 452), (338, 476), (346, 505), (357, 526), (365, 535)],               # down its inner edge to the inner barb
    [(365, 535), (354, 536), (335, 531)],                                       # the barb's underside
    # down the left arm's inner edge, round the hollow, and up to the shank's left edge
    [(335, 531), (339, 549), (349, 567), (360, 578), (376, 586), (389, 587), (402, 585), (406, 583), (422, 569), SHANK_FOOT_LEFT],
    [SHANK_FOOT_LEFT, SHANK_TOP_LEFT],
])

# The shading inside the anchor. Each of these is drawn clipped to the outline above, so only the
# edge that crosses the anchor has to be exact.

# Everything left of the line from the top of the shank to the crown tip is the lit side.
lit_side = polygon([SHANK_TOP_MIDDLE, CROWN_TIP, (391, 760), (200, 760), (200, 300), (520, 300)])

# The left fluke's shaded blade, running on down the inside of the left arm and under the hollow.
# It is drawn past the middle line and clipped to the lit side, so the middle line stays straight.
left_inner_band = outline([
    [(336, 452), (326, 480), (322, 512), (326, 548), (340, 582), (362, 607), (384, 618), (408, 621), (440, 608)],
    [(470, 520)],
    [(380, 500)],
])

# The lighter band along the top of the right arm, widening into the right fluke.
right_inner_band = outline([
    [(466, 612), (462, 640), (471, 654), (481, 658), (513, 657), (537, 650), (553, 642), (575, 626), (586, 615), (599, 598), (610, 575)],
    [(560, 560)],
    [(490, 590)],
])

# ---- The stock (the crossbar) and its two caps ----------------------------------------------------
# Drawn flat around its own middle, then turned to sit across the shank.
STOCK_CENTER = (521, 413)
STOCK_ANGLE = LEAN
STOCK_HALF_LENGTH = 66.5
STOCK_HALF_HEIGHT = 25
STOCK_SPLIT = -1.5   # where the bar's lit top meets its shaded bottom, kept parallel to the bar
CAP_NEAR = 79       # a cap's flat inner side, measured from the middle of the stock
CAP_FAR = 104       # its rounded outer side
CAP_SPLIT = 1       # where the cap's orange top meets its red bottom
CAP_CORNER = 11

# The whole bar in its shaded blue, then the lit top over it, so no seam shows between the two.
stock_bar = polygon([(-STOCK_HALF_LENGTH, -STOCK_HALF_HEIGHT), (STOCK_HALF_LENGTH, -STOCK_HALF_HEIGHT), (STOCK_HALF_LENGTH, STOCK_HALF_HEIGHT), (-STOCK_HALF_LENGTH, STOCK_HALF_HEIGHT)])
stock_top = polygon([(-STOCK_HALF_LENGTH, -STOCK_HALF_HEIGHT), (STOCK_HALF_LENGTH, -STOCK_HALF_HEIGHT), (STOCK_HALF_LENGTH, STOCK_SPLIT), (-STOCK_HALF_LENGTH, STOCK_SPLIT)])


def cap(side):
    """side is -1 for the left cap, 1 for the right. The whole cap in red, then its orange top over it."""
    near = side * CAP_NEAR
    far = side * CAP_FAR
    turn = side * CAP_CORNER
    sweep = 1 if side == 1 else 0
    top = (f'M{near} {-STOCK_HALF_HEIGHT} L{far - turn} {-STOCK_HALF_HEIGHT} '
           f'A{CAP_CORNER} {CAP_CORNER} 0 0 {sweep} {far} {-STOCK_HALF_HEIGHT + CAP_CORNER} '
           f'L{far} {CAP_SPLIT} L{near} {CAP_SPLIT} Z')
    whole = (f'M{near} {-STOCK_HALF_HEIGHT} L{far - turn} {-STOCK_HALF_HEIGHT} '
             f'A{CAP_CORNER} {CAP_CORNER} 0 0 {sweep} {far} {-STOCK_HALF_HEIGHT + CAP_CORNER} '
             f'L{far} {STOCK_HALF_HEIGHT - CAP_CORNER} '
             f'A{CAP_CORNER} {CAP_CORNER} 0 0 {sweep} {far - turn} {STOCK_HALF_HEIGHT} '
             f'L{near} {STOCK_HALF_HEIGHT} Z')
    return f'<path fill="#e64a1a" d="{whole}"/><path fill="#f89a21" d="{top}"/>'


stock_placement = f'translate({STOCK_CENTER[0]} {STOCK_CENTER[1]}) rotate({STOCK_ANGLE})'

# The stock stands a little off the shank: a see-through strip just under it.
gap_under_stock = f'<rect x="-50" y="{STOCK_HALF_HEIGHT - 5}" width="100" height="18.5" transform="{stock_placement}"/>'

# The stock casts a shadow on the shank just above it: a strip of the shaded blue across the lit side.
SHADOW_HEIGHT = 12.5
shadow_over_stock = f'<rect x="-50" y="{-STOCK_HALF_HEIGHT - SHADOW_HEIGHT}" width="100" height="{SHADOW_HEIGHT}" fill="#2b75fd" transform="{stock_placement}"/>'

# ---- The rope ------------------------------------------------------------------------------------
ROPE_WIDTH = 13
ROPE_CLEARANCE = 10   # the see-through margin on each side of the rope where it crosses the shank
rope_points = [(568, 472), (565, 480), (555, 490), (542, 498), (525, 504), (486, 512), (458, 517.5), (440.5, 523.5), (422.5, 533.5), (406, 548.5), (400, 558), (395, 572), (394, 594)]
rope = outline([rope_points], closed=False)
# The rope is drawn before the anchor, so its lower end tucks in behind the arm. The margin stops
# short of that end.
rope_margin = outline([rope_points[:11]], closed=False)

svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 960" width="960" height="960">
  <defs>
    <linearGradient id="bracket" x1="0" y1="375" x2="0" y2="590" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#6fc3f8"/><stop offset=".5" stop-color="#51a5fe"/><stop offset="1" stop-color="#3075f4"/></linearGradient>
    <linearGradient id="ring" x1="545" y1="287" x2="585" y2="385" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#76cdfc"/><stop offset=".5" stop-color="#4896f8"/><stop offset="1" stop-color="#2d76f7"/></linearGradient>
    <linearGradient id="left-band" x1="325" y1="470" x2="430" y2="610" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#2f77ff"/><stop offset=".45" stop-color="#3585fd"/><stop offset=".72" stop-color="#52a6fd"/><stop offset="1" stop-color="#72cbfb"/></linearGradient>
    <linearGradient id="right-band" x1="465" y1="0" x2="605" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#2b75fd"/><stop offset=".3" stop-color="#4a9bfe"/><stop offset=".6" stop-color="#60b7fc"/><stop offset="1" stop-color="#6dc4ff"/></linearGradient>
    <linearGradient id="stock-top" x1="{-STOCK_HALF_LENGTH}" y1="{-STOCK_HALF_HEIGHT}" x2="{STOCK_HALF_LENGTH}" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#72c7fe"/><stop offset="1" stop-color="#4c9afe"/></linearGradient>
    <linearGradient id="rope" x1="570" y1="0" x2="394" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#e04c24"/><stop offset=".17" stop-color="#ed6f1b"/><stop offset=".5" stop-color="#fda21e"/><stop offset=".8" stop-color="#f47725"/><stop offset="1" stop-color="#e84f15"/></linearGradient>
    <clipPath id="anchor-shape"><path d="{anchor}"/></clipPath>
    <clipPath id="lit-side"><path d="{lit_side}"/></clipPath>
    <mask id="gaps" maskUnits="userSpaceOnUse" x="0" y="0" width="960" height="960">
      <rect width="960" height="960" fill="#fff"/>
      <path d="{rope_margin}" fill="none" stroke="#000" stroke-width="{ROPE_WIDTH + 2 * ROPE_CLEARANCE}"/>
      {gap_under_stock}
    </mask>
  </defs>
  <rect width="960" height="960" fill="{NAVY}"/>
  <path fill="url(#bracket)" d="{left_bracket}"/>
  <path fill="url(#bracket)" d="{right_bracket}"/>
  <path fill="url(#ring)" d="{ring}"/>
  <path fill="#2b74f6" d="{ring_shade}"/>
  <path d="{rope}" fill="none" stroke="url(#rope)" stroke-width="{ROPE_WIDTH}" stroke-linecap="round"/>
  <g mask="url(#gaps)">
    <g clip-path="url(#anchor-shape)">
      <path fill="#2b75fd" d="{anchor}"/>
      <path fill="#76d1fc" d="{lit_side}"/>
      <path fill="url(#left-band)" clip-path="url(#lit-side)" d="{left_inner_band}"/>
      <path fill="url(#right-band)" d="{right_inner_band}"/>
      {shadow_over_stock}
    </g>
  </g>
  <g transform="{stock_placement}">
    <path fill="#2e76fe" d="{stock_bar}"/>
    <path fill="url(#stock-top)" d="{stock_top}"/>
    {cap(-1)}
    {cap(1)}
  </g>
</svg>
'''
open('draft.svg', 'w').write(svg)

logo = svg.replace('viewBox="0 0 960 960" width="960" height="960"', 'viewBox="118 278 724 428"')
logo = logo.replace(f'  <rect width="960" height="960" fill="{NAVY}"/>\n', '')
logo = logo.replace('<svg xmlns="http://www.w3.org/2000/svg"', '<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Steadfast Code"')
open('logo.svg', 'w').write(logo)

favicon = svg.replace('viewBox="0 0 960 960" width="960" height="960"', 'viewBox="110 122 740 740"')
favicon = favicon.replace(f'<rect width="960" height="960" fill="{NAVY}"/>', f'<rect x="110" y="122" width="740" height="740" rx="140" fill="{NAVY}"/>')
open('favicon.svg', 'w').write(favicon)
