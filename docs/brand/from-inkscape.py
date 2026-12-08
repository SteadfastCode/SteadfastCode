# Turns Daniel's Inkscape drawing of the logo (docs/brand/logo-inkscape.svg) into the files the site
# serves: logo.svg (transparent, which is public/logo.svg) and favicon.svg (square, on a rounded
# navy tile, which is public/favicon.svg).
#
# The drawing is plain paths: every shape's points are its visible edge, with no mask and no clip
# path, because those made the file hard to edit (a shape's visible edge was not the edge you
# drag). So this script changes no shape. It only leaves out what a browser has no use for (the
# editor's own bookkeeping, its long decimals) and reads each color the way a browser would, where
# Inkscape has put a changed one in `style`. The logo is inlined into every page, so its size is
# page weight.
#
# Run from the repo root: python3 docs/brand/from-inkscape.py docs/brand/logo-inkscape.svg public
# Then: node docs/brand/app-icons.cjs, for the phone icons and the app's launch screens.
import re
import sys
import xml.etree.ElementTree as ET

SVG = '{http://www.w3.org/2000/svg}'
XLINK_HREF = '{http://www.w3.org/1999/xlink}href'
NAVY = '#0b151f'
VIEW_BOX = '118 278 724 428'
FAVICON_VIEW_BOX = '110 122 740 740'

# What a shape keeps. Anything else on it is the editor's.
PAINT_ATTRIBUTES = ('fill', 'fill-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin')
GRADIENT_ATTRIBUTES = ('x1', 'y1', 'x2', 'y2', 'gradientTransform')

# Values that say what a browser does anyway.
DEFAULTS = {'fill-rule': 'nonzero', 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter'}


def number(value):
    """Two decimal places, and whole numbers without the '.0'. Inkscape writes most paths as steps
    from the point before, so a coarser rounding would add up along a long outline."""
    return f'{value:.2f}'.rstrip('0').rstrip('.')


def trim(text):
    """Path data or a transform from the Inkscape file, with its long decimals cut short."""
    return re.sub(r'-?\d*\.\d+', lambda match: number(float(match.group(0))), text)


def style_of(element):
    """The element's `style` as a dictionary. Inkscape writes a changed color there, and `style`
    wins over the attribute of the same name."""
    pairs = {}
    for declaration in (element.get('style') or '').split(';'):
        if ':' in declaration:
            name, value = declaration.split(':', 1)
            pairs[name.strip()] = value.strip()
    return pairs


def markup(tag, attributes, inner=None):
    text = ''.join(f' {name}="{value}"' for name, value in attributes.items())
    if inner is None:
        return f'<{tag}{text}/>'
    return f'<{tag}{text}>{inner}</{tag}>'


def attributes_of(path):
    """A path's paint and its outline, as a browser would read them."""
    style = style_of(path)
    paint = {}
    for name in PAINT_ATTRIBUTES:
        value = style.get(name, path.get(name))
        if value is not None and value != DEFAULTS.get(name):
            paint[name] = value
    has_stroke = paint.get('stroke', 'none') != 'none'
    if not has_stroke:
        # Inkscape leaves a stroke width on shapes that have no stroke.
        for name in ('stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin'):
            paint.pop(name, None)
    paint['d'] = trim(path.get('d'))
    return paint


def stops_of(gradient):
    stops = ''
    for stop in gradient:
        color = style_of(stop).get('stop-color', stop.get('stop-color'))
        stops += markup('stop', {'offset': number(float(stop.get('offset'))), 'stop-color': color})
    return stops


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
    # The editor's own bookkeeping (namedview, metadata), and the defs, which are written separately.
    return ''


def main(source, folder):
    root = ET.parse(source).getroot()
    for unwanted in ('mask', 'clipPath', 'meshgradient', 'filter'):
        if root.find('.//' + SVG + unwanted) is not None:
            raise SystemExit(f'This drawing has a {unwanted}, which the site logo does not use. Take it out in Inkscape so every shape is a plain path, then run this again.')

    by_id = {element.get('id'): element for element in root.iter(SVG + 'linearGradient')}

    def with_stops(gradient):
        """The gradient that holds the colors. When Inkscape reuses a set of colors on another
        shape, it writes a gradient with no stops of its own that points at the one that has them."""
        while len(gradient) == 0 and gradient.get(XLINK_HREF):
            gradient = by_id[gradient.get(XLINK_HREF).lstrip('#')]
        return gradient

    gradients = {}
    for element in by_id.values():
        vector = {'id': element.get('id'), 'gradientUnits': 'userSpaceOnUse'}
        for name in GRADIENT_ATTRIBUTES:
            if element.get(name) is not None:
                vector[name] = trim(element.get(name))
        gradients[element.get('id')] = markup('linearGradient', vector, stops_of(with_stops(element)))

    shapes = ''.join(element_markup(child, '  ') for child in root)
    used = set(re.findall(r'url\(#([\w-]+)\)', shapes))
    defs = ''.join(f'    {gradients[name]}\n' for name in gradients if name in used)
    drawing = '  <defs>\n' + defs + '  </defs>\n' + shapes

    logo = f'<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Steadfast Code" viewBox="{VIEW_BOX}">\n{drawing}</svg>\n'
    with open(f'{folder}/logo.svg', 'w') as file:
        file.write(logo)

    x, y, width, height = FAVICON_VIEW_BOX.split()
    tile = f'  <rect x="{x}" y="{y}" width="{width}" height="{height}" rx="140" fill="{NAVY}"/>\n'
    favicon = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{FAVICON_VIEW_BOX}">\n{tile}{drawing}</svg>\n'
    with open(f'{folder}/favicon.svg', 'w') as file:
        file.write(favicon)


main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else '.')
