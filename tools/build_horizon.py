"""Convert the public Planck HiPS tiles and DR16Q catalogue to the two sky buffers."""
from pathlib import Path
import gzip
import argparse

import numpy as np
from astropy import units as u
from astropy.coordinates import SkyCoord
from astropy.cosmology import Planck18
from astropy.io import fits
from astropy_healpix import HEALPix
from scipy.integrate import cumulative_trapezoid

textures = Path(__file__).resolve().parents[1] / 'textures'


def temperature_grid(folder):
    # ESA and the Planck Collaboration, SMICA R3 via CDS (ODbL 1.0).
    # https://alasky.cds.unistra.fr/PLANCK/R3/CMB-smica-R3/Norder1/Dir0/Npix{0..47}.fits
    # Undo the nested HEALPix bit interleaving within each order-1 tile.
    p = np.arange(256 ** 2)
    x = sum(((p >> (2 * k)) & 1) << k for k in range(8))
    y = sum(((p >> (2 * k + 1)) & 1) << k for k in range(8))
    sky = np.concatenate([fits.getdata(folder / f'Npix{i}.fits')[255 - x, y] for i in range(48)])
    sky *= 1e6
    if not np.isfinite(sky).all():
        raise ValueError('Incomplete Planck sky')
    healpix = HEALPix(nside=512, order='nested')
    width, height = 3072, 1536
    grid = np.empty((height, width))
    longitude = (np.arange(width) + .5) * 360 / width
    for j in range(0, height, 48):
        latitude = (np.arange(j, j + 48) + .5) * 180 / height - 90
        grid[j:j + 48] = healpix.interpolate_bilinear_lonlat(
            longitude[None, :] * u.deg, latitude[:, None] * u.deg, sky)
    return np.clip(np.rint(grid / 3) + 128, 0, 255).astype('u1')


def select_quasars(rows, count=125000):
    # SDSS DR16Q v4. Reject questionable identifications and contrary visual
    # classes. 0 is uninspected, 3 a quasar and 30 a quasar with BALs.
    valid = ((rows['IS_QSO_FINAL'] == 1) & np.isin(rows['CLASS_PERSON'], [0, 3, 30])
             & (rows['Z'] > 0) & (rows['Z'] <= 7.1))
    order = np.flatnonzero(valid)
    names = rows['SDSS_NAME'][order]
    if len(order) < count or len(np.unique(names)) != len(order) or np.any(names == ''):
        raise ValueError('Need enough distinct SDSS designations')
    ordered = order[np.argsort(names)]
    rng = np.random.Generator(np.random.PCG64(2018))
    return ordered[rng.choice(len(ordered), count, replace=False)]


def quasars(catalog):
    # Lyke et al. (2020). Use the original double precision values instead
    # of rounded table exports. Copy only these six fields from the mmap.
    with fits.open(catalog, memmap=True) as hdus:
        data = hdus[1].data
        if len(data) != 750414:
            raise ValueError('Expected the complete DR16Q v4 catalogue')
        rows = {key: data[key].copy() for key in
                ('SDSS_NAME', 'RA', 'DEC', 'Z', 'IS_QSO_FINAL', 'CLASS_PERSON')}
    ids = select_quasars(rows)
    names = rows['SDSS_NAME'][ids]
    ra, dec, z = (rows[col][ids] for col in ('RA', 'DEC', 'Z'))
    if not ((ra >= 0) & (ra < 360) & (np.abs(dec) <= 90)).all():
        raise ValueError('Invalid DR16Q directions')
    axes = SkyCoord(ra=ra * u.deg, dec=dec * u.deg).galactic.cartesian
    grid = np.linspace(0, 7.1, 71001)
    distances = cumulative_trapezoid(Planck18.hubble_distance.to_value(u.Glyr) /
                                     Planck18.efunc(grid), grid, initial=0)
    directions = np.stack([-axes.y.value, axes.z.value, -axes.x.value], axis=1)
    xyz = np.rint(directions * np.interp(z, grid, distances)[:, None] * 1000)
    if not ((np.linalg.norm(xyz, axis=1) > 0) & (np.abs(xyz).max(axis=1) < 32768)).all():
        raise ValueError('Invalid comoving coordinates')
    return xyz.astype('<i2'), names


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tiles', type=Path, help='Planck tile directory, or - to leave it unchanged')
    parser.add_argument('catalog', type=Path, help='SDSS DR16Q_v4.fits')
    args = parser.parse_args()
    xyz, names = quasars(args.catalog)
    if args.tiles != Path('-'):
        temperature_grid(args.tiles).tofile(textures / 'planck-smica.bin')
    xyz.tofile(textures / 'dr16q.bin')
    # One line per plotted triple. Keep identifiers out of browser assets.
    index = Path(__file__).with_name('dr16q-ids.txt.gz')
    with index.open('wb') as out, gzip.GzipFile(filename='', fileobj=out, mode='wb', mtime=0) as dest:
        dest.write(('\n'.join(names) + '\n').encode('ascii'))
