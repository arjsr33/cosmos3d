"""Build compact geometric moon tracks from local JPL satellite kernels.

Run python3 tools/build_moons.py INPUTS OUTPUT in the project root. INPUTS
contains the JPL /sats/elem/ page saved as elem and the BSP files below.
Requires numpy, jplephem, spiceypy and beautifulsoup4. Never redistribute
the full SPK files in the browser. Use the official JPL ephemeris catalogue
https://ssd.jpl.nasa.gov/sats/ephem/ and the following public directories.
"""
import argparse
import csv
import json
import re
import struct
from functools import lru_cache
from pathlib import Path

import numpy as np
import spiceypy as spice
from bs4 import BeautifulSoup
from jplephem.spk import SPK

SSD = 'https://ssd.jpl.nasa.gov/ftp/eph/satellites/bsp/'
NAIF = 'https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/satellites/'
HAUMEA = 'tnosat_v001b_20136108_jpl110_20221014'
ERIS = 'tnosat_v001_20136199_jpl080_20220908'
CENTERS = {
    'Mars': (499, 'mar099s'), 'Jupiter': (599, 'jup365'), 'Saturn': (699, 'sat441'),
    'Uranus': (799, 'ura184'), 'Neptune': (899, 'nep098'), 'Pluto': (999, 'plu060'),
    'Haumea': (920136108, HAUMEA), 'Eris': (920136199, ERIS)
}
# Nominal two-body GM (km³/s²) conditions the interpolator only.
# The state at a knot is independent of this choice.
GM = dict(Mars=42828.38, Jupiter=126686535., Saturn=37931207., Uranus=5793951.,
          Neptune=6835100., Pluto=975.5, Haumea=268., Eris=1108.)
BEGIN, END = 2458849.5, 2464693.5  # midnight TDB 2020-01-01 to 2036-01-01
TAU = 2 * np.pi
EPS = np.radians(84381.448 / 3600)
ECLIPTIC = np.array([[1, 0, 0], [0, np.cos(EPS), -np.sin(EPS)], [0, np.sin(EPS), np.cos(EPS)]])


def source(kernel):
    base = NAIF if kernel in ('sat415', 'sat441', 'sat393_daphnis', 'mar099s') else SSD
    return base + kernel + '.bsp'


def targets(folder):
    result = {}
    table = BeautifulSoup((folder / 'elem').read_bytes(), 'html.parser').select_one('table')
    for row in table.select('tr')[1:]:
        fields = [' '.join(td.stripped_strings) for td in row.select('td')]
        if not fields or fields[1] not in CENTERS:
            continue
        planet, name, code, kernel = fields[1:5]
        name = re.sub(r'^S(\d{4})_([A-Z])_?', r'S/\1 \2', name)
        name = {'Magaclite': 'Megaclite', 'Philophrosyn': 'Philophrosyne'}.get(name, name)
        kernel = kernel.lower()
        if planet in ('Uranus', 'Mars') or name == 'Nereid':
            kernel = CENTERS[planet][1]
        # The mean-element table still links SAT455. SAT482 replaces these
        # 128 irregulars, but its s2023_part2 segment for S38 predates the
        # separate SAT481 solution. Compare the two SSD release logs.
        if planet == 'Saturn' and 65158 <= int(code) <= 65285:
            kernel = 'sat481' if int(code) == 65273 else 'sat482'
        if name == 'Daphnis':
            kernel = 'sat393_daphnis'
        result[name] = (planet, int(code), kernel, float(fields[13]))
    result['Hiʻiaka'] = ('Haumea', 120136108, HAUMEA, 49.462)
    result['Namaka'] = ('Haumea', 220136108, HAUMEA, 18.2783)
    result['Dysnomia'] = ('Eris', 120136199, ERIS, 15.785899)
    return result


@lru_cache(None)
def opened(path):
    return SPK.open(str(path))


def state(path, code, times):
    # Evaluate target and host directly in their common barycentric frame.
    out = np.full((len(times), 6), np.nan)
    for seg in opened(path).segments:
        if seg.target != code:
            continue
        mask = (times >= seg.start_jd) & (times <= seg.end_jd)
        if not mask.any():
            continue
        if seg.data_type == 17:
            spice.furnsh(str(path))
            try:
                for i in np.flatnonzero(mask):
                    out[i] = spice.spkgeo(code, (times[i] - 2451545) * 86400, 'J2000', seg.center)[0]
            finally:
                spice.unload(str(path))
        elif seg.data_type == 2:
            pos, vel = seg.compute_and_differentiate(times[mask])
            out[mask, :3] = pos.T
            out[mask, 3:] = vel.T / 86400
        elif seg.data_type == 3:
            out[mask] = seg.compute(times[mask]).T
        else:
            raise ValueError(f'Unsupported SPK segment for {code}')
    if not np.isfinite(out).all():
        raise ValueError(f'Missing SPK sample for {code}')
    return out


def vectors(folder, planet, code, kernel, times):
    center, planet_kernel = CENTERS[planet]
    data = state(folder / (kernel + '.bsp'), code, times)
    if kernel not in ('sat393_daphnis', 'sat480'):
        data -= state(folder / (planet_kernel + '.bsp'), center, times)
    return data[:, :3] @ ECLIPTIC, data[:, 3:] @ ECLIPTIC


def norm(v):
    return np.linalg.norm(v, axis=1)


def rotate(p, q, angle):
    c, s = np.cos(angle)[:, None], np.sin(angle)[:, None]
    return c*p + s*q, c*q - s*p


def elements(r, v, mu, phase):
    # Rotate away both the fast mean motion and the equation of center.
    # Store two slowly turning basis vectors, two nonsingular eccentricity
    # components and a scale. Circular and retrograde orbits need no special pole.
    h = np.cross(r, v)
    length, momentum = norm(r), norm(h)
    u = r / length[:, None]
    tangent = np.cross(h / momentum[:, None], u)
    x = momentum**2 / (mu * length) - 1  # e cos(true anomaly)
    y = np.sum(u*v, axis=1) * momentum / mu
    e = np.hypot(x, y)
    if np.any(e >= 1):
        raise ValueError('Expected bound ellipse')
    nu = np.arctan2(y, x)
    E = np.arctan2(np.sqrt(1-e*e)*y, e*e+x)
    delta = E - e*np.sin(E) - phase
    p, q = rotate(u, tangent, delta-nu)
    axis = length * (1+x) / (1-e*e)
    return np.column_stack((p, q, e*np.cos(delta), -e*np.sin(delta), axis))


def sample(values, index, phase):
    # Match the runtime cubic, including one-sided tangents at each end.
    k = np.minimum(index.astype(int), len(values)-2)
    t = (index-k)[:, None]
    a, b = values[k], values[k+1]
    m = np.where((k == 0)[:, None], b-a, (b-values[k-1]) / 2)
    d = np.where((k == len(values)-2)[:, None], b-a,
                 (values[np.minimum(k+2, len(values)-1)]-a) / 2)
    row = a + t * (m + t * (3*(b-a)-2*m-d + t*(2*(a-b)+m+d)))
    p, q = row[:, :3], row[:, 3:6]
    p /= norm(p)[:, None]
    normal = np.cross(p, q)
    q = np.cross(normal / norm(normal)[:, None], p)
    w = np.arctan2(row[:, 7], row[:, 6])
    a, b = rotate(p, q, w)
    e = np.hypot(row[:, 6], row[:, 7])
    M = (phase-w+np.pi) % TAU - np.pi
    E = np.where(e > .8, np.copysign(np.pi, M), M)
    for _ in range(16):
        E -= (E-e*np.sin(E)-M)/(1-e*np.cos(E))
    return ((np.cos(E)-e)[:, None]*a + (np.sin(E)*np.sqrt(1-e*e))[:, None]*b)*row[:, 8:9]


def errors(actual, prediction):
    cross = norm(np.cross(actual, prediction))
    return np.degrees(np.arctan2(cross, np.sum(actual*prediction, axis=1)))


def fit(folder, name, target):
    planet, code, kernel, period = target
    start, end = BEGIN, END
    if kernel in (HAUMEA, ERIS):
        end = 2462502.5
    if name == 'Daphnis':
        start, end = 2453005.5, 2458134.5
    mu = GM[planet]
    def get(t):
        r, v = vectors(folder, planet, code, kernel, t)
        if 902 <= code <= 905:
            # Remove the common 6.4-day Pluto reflex motion for compression.
            # The decoder restores exactly this multiple of the Charon track.
            rc, vc = vectors(folder, planet, 901, kernel, t)
            r -= .1085 * rc
            v -= .1085 * vc
        return r, v
    # Refine the carrier frequency from a local linear trend in the
    # de-rotated longitude. This controls knot count, not the fitted positions.
    rate = TAU / period
    duration = end-start
    grid = np.linspace(start, end, 2049)
    r, v = get(grid)
    # Match the effective central acceleration on nearly circular orbits
    # (including oblateness) to avoid an artificial short-period eccentricity.
    parameter = norm(np.cross(r, v))**2 / norm(r)
    if np.ptp(parameter) < .12 * mu:
        mu = np.median(parameter)
    base = elements(r, v, mu, rate*(grid-start))
    angle = np.unwrap(np.arctan2(base[:, :3] @ base[0, 3:6], base[:, :3] @ base[0, :3]))
    rate += np.polyfit(grid-start, angle, 1)[0]
    unit = np.max(base[:, 8]) / 29400
    intervals = 16
    while intervals <= 65536:
        knots = np.linspace(start, end, intervals+1)
        raw = elements(*get(knots), mu, rate*(knots-start))
        scale = np.array([1/32767]*8+[unit])
        quantized = np.rint(raw/scale)
        if np.max(np.abs(quantized)) > 32767:
            raise ValueError(f'Coefficient overflow for {name}')
        values = quantized * scale
        test = (np.arange(max(2048, intervals*4))+.37)/max(2048, intervals*4)
        t = start + test*duration
        ref, _ = get(t)
        pred = sample(values, test*intervals, rate*(t-start))
        if errors(ref, pred).max() < (.03 if code == 607 else .36):
            break
        intervals *= 2
    else:
        raise ValueError(f'Unresolved motion for {name}')
    return dict(name=name, code=code, kernel=kernel, start=start, end=end, rate=rate,
                unit=unit, intervals=intervals), quantized.astype('<i2')


def predict(fits, code, dates):
    meta, raw = fits[code]
    dt = dates - meta['start']
    knots = raw * np.array([1/32767]*8 + [meta['unit']])
    at = dt / (meta['end'] - meta['start']) * meta['intervals']
    xyz = sample(knots, at, dt * meta['rate'])
    if 902 <= code <= 905:
        xyz += .1085 * predict(fits, 901, dates)
    return xyz


def saturn_elements(folder, selected):
    """Saturn-centered osculating fallbacks for the December 2026 solutions."""
    gm = 37931206.23  # SAT441, km^3/s^2
    epoch = 2461041.5  # 2026-01-01 TDB, ecliptic J2000
    for name, (host, code, kernel, _) in selected.items():
        if kernel not in ('sat481', 'sat482'):
            continue
        r, v = vectors(folder, host, code, kernel, np.array([epoch]))
        rp, e, inc, node, arg, mean, _, _ = spice.oscelt(
            np.concatenate((r[0], v[0])), (epoch - 2451545) * 86400, gm)
        axis = rp / (1 - e)
        period = TAU * np.sqrt(axis**3 / gm) / 86400
        yield [name, kernel, epoch, round(float(axis), 2), round(e, 8),
               *(round(float(np.degrees(x) % 360), 6) for x in (inc, node, arg, mean)),
               round(float(period), 6)]


def build(folder, output, audit):
    selected = targets(folder)
    if len(selected) != 462:
        raise ValueError('Review changes to the JPL satellite list before regenerating')
    fits = {t[1]: fit(folder, name, t) for name, t in selected.items()}
    groups = {}
    rows = []
    if audit:
        audit.mkdir(parents=True, exist_ok=True)
    for name, (host, code, kernel, _) in selected.items():
        meta, raw = fits[code]
        start, end = meta['start'], meta['end']
        # Independent stratified checks between training and tuning points.
        count = max(5844, 5 * meta['intervals'])
        rng = np.random.default_rng(1861 + code)
        dates = np.r_[start, start + (end-start)*(np.arange(count)+rng.random(count))/count, end]
        ref, _ = vectors(folder, host, code, kernel, dates)
        estimate = predict(fits, code, dates)
        error = errors(ref, estimate)
        if not np.isfinite(error).all() or error.max() >= .8:
            raise ValueError(f'{name} failed the angular accuracy check')
        meta.update(samples=len(dates), p95=round(np.quantile(error, .95), 5),
                    maximum=round(error.max(), 5), url=source(kernel))
        if audit:
            diff = norm(ref-estimate)
            rows.append([name, host, code, kernel, start, end, meta['intervals'], len(dates),
                         np.median(error), np.quantile(error, .95), error.max(), dates[error.argmax()],
                         diff.max(), (diff/norm(ref)).max(), source(kernel)])
            np.column_stack((dates, ref)).astype('<f8').tofile(audit / f'{code}.bin')
        # The regular Jupiter and Saturn views only need their featured moons.
        outer = (host == 'Jupiter' and code > 505) or (host == 'Saturn' and code > 609)
        group = host + ('-extra' if outer else '')
        groups.setdefault(group, []).append((meta, raw))

    output.mkdir(parents=True, exist_ok=True)
    for group, entries in groups.items():
        header = json.dumps([m for m, _ in entries], separators=(',', ':')).encode()
        header += b' ' * (len(header) % 2)
        with (output / (group + '.bin')).open('wb') as f:
            f.write(struct.pack('<4sI', b'MON1', len(header)))
            f.write(header)
            for _, raw in entries:
                raw.tofile(f)
    if audit:
        with (audit / 'saturn-elements.csv').open('w', newline='') as f:
            writer = csv.writer(f)
            writer.writerow(['name', 'kernel', 'jd_tdb', 'a_km', 'e', 'i', 'node', 'arg', 'mean', 'days'])
            writer.writerows(saturn_elements(folder, selected))
        with (audit / 'residuals.csv').open('w', newline='') as f:
            writer = csv.writer(f)
            writer.writerow(['name', 'planet', 'target', 'source', 'jd_start', 'jd_end', 'intervals',
                             'n', 'median_deg', 'p95_deg', 'max_deg', 'jd_max', 'max_km',
                             'max_fraction', 'url'])
            writer.writerows(rows)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('inputs', type=Path)
    parser.add_argument('output', type=Path, nargs='?', default=Path('src/catalogues/tracks'))
    parser.add_argument('--audit', type=Path, help='External directory for independent test vectors')
    args = parser.parse_args()
    build(args.inputs, args.output, args.audit)
