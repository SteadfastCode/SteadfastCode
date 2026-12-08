# Turns Daniel's Inkscape drawing of the logo (docs/brand/logo-inkscape.svg) into the files the site
# serves: logo.svg (transparent, which is public/logo.svg) and favicon.svg (square, on a rounded
# navy tile, which is public/favicon.svg).
#
# Why not serve the Inkscape file as it is: the drawing gets its gaps (around the rope, under the
# stock) from a mask, and its shading from shapes clipped to the anchor's outline. Those work, but
# they make the file hard to edit, because a shape's visible edge is not the edge you drag. This
# script does the cutting once, so every shape in the output is a plain path whose points are its
# real edge, with no mask and no clipping. It also drops what a browser cannot use: the mesh
# gradient on the lit side (only Inkscape draws those) becomes a plain gradient in its colors, and
# the editor's own bookkeeping is left out.
#
# Run, in a scratch folder: python3 docs/brand/from-inkscape.py docs/brand/logo-inkscape.svg
# Needs: pip install svgpathtools shapely. Then copy logo.svg and favicon.svg into public/, and
# render public/apple-touch-icon.png from the favicon's square without the rounded corners, at 180px.
import re
import sys
import xml.etree.ElementTree as ET

from shapely import affinity
from shapely.geometry import LineString, Polygon, box
from shapely.ops import unary_union
from svgpathtools import Arc, CubicBezier, Line, parse_path

SVG = '{http://www.w3.org/2000/svg}'
NAVY = '#0b151f'
VIEW_BOX = '118 278 724 428'
FAVICON_VIEW_BOX = '110 122 740 740'

# The lit side's mesh gradient, as a plain one: its pale corner color at the top, its light blue at
# the bottom.
LIT_TOP = '#c9edfe'
LIT_BOTTOM = '#a8e1fd'

SAMPLES_PER_CURVE = 24      # points taken along each curve before the cutting
TOLERANCE = 0.3             # how far, in drawing units, an output edge may stray from the true one
CORNER_DEGREES = 28         # a sharper turn than this stays a corner
STRAIGHT_LENGTH = 30        # an edge at least this long with nothing between its ends is a straight line


def matrix_of(transform):
    """An SVG transform attribute as shapely's [a, b, d, e, xoff, yoff]."""
    result = [1, 0, 0, 1, 0, 0]
    for name, numbers in re.findall(r'(\w+)\s*\(([^)]*)\)', transform or ''):
        values = [float(v) for v in re.split(r'[\s,]+', numbers.strip())]
        if name == 'translate':
            step = [1, 0, 0, 1, values[0], values[1] if len(values) > 1 else 0]
        elif name == 'rotate':
            import math
            angle = math.radians(values[0])
            cos, sin = math.cos(angle), math.sin(angle)
            cx, cy = (values[1], values[2]) if len(values) > 2 else (0, 0)
            step = [cos, -sin, sin, cos, cx - cos * cx + sin * cy, cy - sin * cx - cos * cy]
        elif name == 'matrix':
            a, b, c, d, e, f = values
            step = [a, c, b, d, e, f]
        elif name == 'scale':
            step = [values[0], 0, 0, values[1] if len(values) > 1 else values[0], 0, 0]
        else:
            raise SystemExit(f'A transform this script does not know: {name}')
        # result then step, as one matrix
        a1, b1, d1, e1, x1, y1 = result
        a2, b2, d2, e2, x2, y2 = step
        result = [a1 * a2 + b1 * d2, a1 * b2 + b1 * e2, d1 * a2 + e1 * d2, d1 * b2 + e1 * e2,
                  a1 * x2 + b1 * y2 + x1, d1 * x2 + e1 * y2 + y1]
    return result


def compose(outer, inner):
    a1, b1, d1, e1, x1, y1 = outer
    a2, b2, d2, e2, x2, y2 = inner
    return [a1 * a2 + b1 * d2, a1 * b2 + b1 * e2, d1 * a2 + e1 * d2, d1 * b2 + e1 * e2,
            a1 * x2 + b1 * y2 + x1, d1 * x2 + e1 * y2 + y1]


def polygon_of(d, matrix):
    """A path's d attribute as a shapely shape, in the drawing's own coordinates."""
    shapes = []
    for subpath in parse_path(d).continuous_subpaths():
        points = []
        for segment in subpath:
            steps = 1 if isinstance(segment, Line) else SAMPLES_PER_CURVE
            for i in range(steps):
                point = segment.point(i / steps)
                points.append((point.real, point.imag))
        end = subpath[-1].end
        points.append((end.real, end.imag))
        if len(points) >= 4:
            shapes.append(Polygon(points).buffer(0))
    shape = shapes[0] if shapes else Polygon()
    # Later subpaths are holes or separate pieces; even-odd is enough for what Inkscape draws here.
    for extra in shapes[1:]:
        shape = shape.symmetric_difference(extra)
    return affinity.affine_transform(shape, matrix)


def stroke_of(d, matrix, width):
    """A stroked line (the rope, or the mask's rope margin) as the shape it covers."""
    path = parse_path(d)
    points = []
    for segment in path:
        steps = 1 if isinstance(segment, Line) else SAMPLES_PER_CURVE
        for i in range(steps):
            point = segment.point(i / steps)
            points.append((point.real, point.imag))
    points.append((path[-1].end.real, path[-1].end.imag))
    line = affinity.affine_transform(LineString(points), matrix)
    return line.buffer(width / 2, cap_style='flat', join_style='round')


def turn_degrees(before, here, after):
    import math
    angle_in = math.atan2(here[1] - before[1], here[0] - before[0])
    angle_out = math.atan2(after[1] - here[1], after[0] - here[0])
    turn = abs(math.degrees(angle_out - angle_in)) % 360
    return min(turn, 360 - turn)


def length(a, b):
    return ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5


def number(value):
    """One decimal place is plenty on a 960-wide drawing, and whole numbers go without the '.0'.
    The logo is inlined into every page, so its size is page weight."""
    return f'{value:.1f}'.removesuffix('.0')


def fmt(point):
    return f'{number(point[0])} {number(point[1])}'


def trim(d):
    """Path data copied from the Inkscape file, with its long decimals cut to one place."""
    return re.sub(r'-?\d+\.\d+', lambda match: number(float(match.group(0))), d)


def ring_to_d(ring):
    """One closed outline as path data: straight edges as lines, the rest as smooth curves through
    a few points, with the corners kept sharp."""
    points = list(ring.simplify(TOLERANCE).coords)[:-1]
    count = len(points)
    if count < 3:
        return ''

    corner = []
    for i in range(count):
        corner.append(turn_degrees(points[i - 1], points[i], points[(i + 1) % count]) > CORNER_DEGREES)

    straight = []
    for i in range(count):
        straight.append(length(points[i], points[(i + 1) % count]) >= STRAIGHT_LENGTH)

    def tangent(i):
        """The direction the outline is heading at point i, or None at a corner."""
        if corner[i]:
            return None
        before, after = points[i - 1], points[(i + 1) % count]
        # Next to a straight edge, the curve leaves along that edge, so the join is smooth.
        if straight[i - 1] and not straight[i]:
            before, after = points[i - 1], points[i]
        elif straight[i] and not straight[i - 1]:
            before, after = points[i], points[(i + 1) % count]
        size = length(before, after) or 1
        return ((after[0] - before[0]) / size, (after[1] - before[1]) / size)

    d = f'M{fmt(points[0])}'
    for i in range(count):
        start, end = points[i], points[(i + 1) % count]
        if straight[i]:
            d += f' L{fmt(end)}'
            continue
        reach = length(start, end) / 3
        leave, arrive = tangent(i), tangent((i + 1) % count)
        control_1 = (start[0] + leave[0] * reach, start[1] + leave[1] * reach) if leave else start
        control_2 = (end[0] - arrive[0] * reach, end[1] - arrive[1] * reach) if arrive else end
        if not leave and not arrive:
            d += f' L{fmt(end)}'
        else:
            d += f' C{fmt(control_1)} {fmt(control_2)} {fmt(end)}'
    return d + ' Z'


def shape_to_d(shape):
    pieces = []
    polygons = [shape] if shape.geom_type == 'Polygon' else [g for g in getattr(shape, 'geoms', []) if g.geom_type == 'Polygon']
    for polygon in polygons:
        if polygon.area < 1:
            continue    # a crumb left by the cutting
        pieces.append(ring_to_d(polygon.exterior))
        for hole in polygon.interiors:
            pieces.append(ring_to_d(hole))
    return ' '.join(piece for piece in pieces if piece)


def gradient_markup(element, shift):
    """A gradient from the Inkscape file, moved into the drawing's own coordinates, without the
    editor's extra attributes."""
    tag = element.tag.replace(SVG, '')
    matrix = compose(shift, matrix_of(element.get('gradientTransform')))
    attributes = f'id="{element.get("id")}" gradientUnits="userSpaceOnUse"'
    for name in ('x1', 'y1', 'x2', 'y2'):
        attributes += f' {name}="{number(float(element.get(name)))}"'
    if matrix != [1, 0, 0, 1, 0, 0]:
        attributes += ' gradientTransform="matrix(' + ' '.join(f'{v:.4g}' for v in matrix) + ')"'
    stops = ''
    for stop in element:
        color = stop.get('stop-color')
        match = re.search(r'stop-color:\s*(#[0-9a-fA-F]+)', stop.get('style') or '')
        if match:
            color = match.group(1)    # Inkscape puts a changed color in style, which wins
        stops += f'<stop offset="{float(stop.get("offset")):.3g}" stop-color="{color}"/>'
    return f'<{tag} {attributes}>{stops}</{tag}>'


def element_markup(element, indent):
    """One path, or a group with its transform and its paths, kept in the order Inkscape drew them."""
    tag = element.tag.replace(SVG, '')
    if tag == 'path':
        return indent + markup('path', attributes_of(element)) + '\n'
    if tag == 'g':
        inner = ''.join(element_markup(child, indent + '  ') for child in element)
        if not inner:
            return ''
        transform = element.get('transform')
        opening = f'<g transform="{trim(transform)}">' if transform else '<g>'
        return f'{indent}{opening}\n{inner}{indent}</g>\n'
    return ''    # the editor's own bookkeeping (namedview, metadata), and the defs, which are written separately


def main(source):
    root = ET.parse(source).getroot()
    if root.find('.//' + SVG + 'mask') is not None or root.find('.//' + SVG + 'clipPath') is not None:
        raise SystemExit('This drawing uses a mask or a clip path. Release it in Inkscape (Object, Mask or Clip, Release) and cut the shapes by hand, then run this again.')

    gradients = {}
    for element in root.iter():
        tag = element.tag.replace(SVG, '')
        if tag == 'linearGradient':
            vector = {name: element.get(name) for name in GRADIENT_ATTRIBUTES if element.get(name) is not None}
            vector['id'] = element.get('id')
            vector['gradientUnits'] = 'userSpaceOnUse'
            gradients[element.get('id')] = markup('linearGradient', {key: vector[key] for key in ('id', 'gradientUnits', 'x1', 'y1', 'x2', 'y2', 'gradientTransform') if key in vector}, stops_of(element))
        elif tag == 'meshgradient':
            if element.get('id') not in MESH_STAND_INS:
                raise SystemExit(f'No stand-in is listed for the mesh gradient "{element.get("id")}". Add its vector and two colors to MESH_STAND_INS.')
            x1, y1, x2, y2, top, bottom = MESH_STAND_INS[element.get('id')]
            stops = f'<stop offset="0" stop-color="{top}"/><stop offset="1" stop-color="{bottom}"/>'
            gradients[element.get('id')] = markup('linearGradient', {'id': element.get('id'), 'gradientUnits': 'userSpaceOnUse', 'x1': x1, 'y1': y1, 'x2': x2, 'y2': y2}, stops)

    used = set(re.findall(r'url\(#([\w-]+)\)', ET.tostring(root, encoding='unicode')))
    defs = ''.join(f'    {gradients[name]}\n' for name in gradients if name in used)
    shapes = ''.join(element_markup(child, '  ') for child in root)
    drawing = '  <defs>\n' + defs + '  </defs>\n' + shapes

    logo = f'<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Steadfast Code" viewBox="{VIEW_BOX}">\n{drawing}</svg>\n'
    open('logo.svg', 'w').write(logo)

    x, y, width, height = FAVICON_VIEW_BOX.split()
    tile = f'  <rect x="{x}" y="{y}" width="{width}" height="{height}" rx="140" fill="{NAVY}"/>\n'
    favicon = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{FAVICON_VIEW_BOX}">\n{tile}{drawing}</svg>\n'
    open('favicon.svg', 'w').write(favicon)


main(sys.argv[1])
