import type { Specification } from './bodies.ts'
import { Appearance } from './appearance.ts'
import { MoonFits } from './catalogues/moon-fits.ts'
import { SatelliteOrbits } from './catalogues/satellites.ts'

// Heliocentric elements from JPL SBDB, except the three Horizons solutions below. Axes in AU, angles in degrees, periods in days.
// https://ssd-api.jpl.nasa.gov/doc/sbdb.html
const Catalog = (() => {
  // Name, type, epoch JD, a, e, inclination, node, argument, mean anomaly, period,
  // mean diameter (km), spin (hours), compact axis and radius, color, caption.
  // JPL Horizons ELEMENTS, center 500@10, ecliptic J2000, AU-D.
  // JD 2461041.5 TDB, represented as UTC for the simulation clock.
  const horizonsEpoch = 2461041.5 - 69.184 / 86400
  const solar: [string, string, number, number, number, number, number, number, number, number, number, number | null, number, number, number, string][] = [
    ['Ceres', 'Dwarf planet', 2461200.5, 2.765552595, 0.0796922951, 10.5880278018, 80.2486268204, 73.2942145302, 274.4193463761, 1679.853119759, 939.4, 9.07417, 17.25, 0.42, 0xcac3b9,
      'Bright patches inside Occator crater contain salts left behind by briny water.'],
    ['Pluto', 'Dwarf planet', 2457588.5, 39.5886293852, 0.2518378779, 17.14771141, 110.2923840543, 113.7090015159, 38.6836634732, 90981.7164771835, 2376.6, 153.2935, 35.5, 0.58, 0xf0c2a8,
      'The western half of Pluto’s bright heart is a vast glacier of nitrogen ice.'],
    ['Haumea', 'Dwarf planet', 2461200.5, 43.0602902365, 0.1944430149, 28.2084739304, 121.7860561329, 240.6905472509, 223.2104118812, 103208.1173403618, 1595.0, 3.9154, 37.8, 0.57, 0xc2b6a6,
      'Haumea spins once in about four hours. Its rapid spin helps explain its long shape. A narrow ring surrounds the equator of this ice-covered dwarf planet.'],
    ['Makemake', 'Dwarf planet', 2461200.5, 45.570933173, 0.1588889954, 29.0278560374, 79.2948338209, 297.0922733397, 169.9379962048, 112364.8068762869, 1430.0, 22.8266, 39, 0.49, 0xe99e85,
      'Frozen methane gives this distant world a very reflective surface.'],
    ['Eris', 'Dwarf planet', 2461200.5, 67.9339468785, 0.4382385348, 43.9258279472, 36.0047704442, 150.794923584, 211.774434275, 204516.6629430732, 2326.0, 15.785899 * 24, 41, 0.53, 0xf3e3de,
      'Eris is slightly smaller than Pluto but more massive. Its rotation is consistent with tidal locking to Dysnomia. We use the moon’s orbital period for the spin.'],
    ['Vesta', 'Asteroid', 2461200.5, 2.3613659651, 0.0902037438, 7.1439255451, 103.701293265, 151.4686478222, 81.1901560769, 1325.3890429111, 522.77, 5.3421276322, 16.55, 0.29, 0xd4cfc8,
      'The Dawn spacecraft mapped a huge impact basin near Vesta’s south pole.'],
    ['Pallas', 'Asteroid', 2461200.5, 2.7695590107, 0.2307000996, 34.9327932185, 172.8866193358, 310.9699161652, 254.2496521743, 1683.5048095648, 513.0, 7.8132214, 17.35, 0.27, 0xb3b2ae,
      'Look from the side to see how far Pallas travels above and below the main belt.'],
    ['Hygiea', 'Asteroid', 2461200.5, 3.150974034, 0.1067092741, 3.8295299464, 283.1198927509, 312.4242387345, 252.034424236, 2042.9872833496, 407.12, 13.828, 18.28, 0.26, 0x939494,
      'Hygiea follows a nearly circular path in the outer part of the main belt.'],
    ['Juno', 'Asteroid', 2461200.5, 2.6709895271, 0.2556999837, 12.986592366, 169.8115953492, 247.8950743076, 262.7322944884, 1594.4345795271, 246.596, 7.21, 17, 0.24, 0xb69c8a,
      'Juno’s elongated orbit takes it across a wide range of distances from the Sun.'],
    ['Eros', 'Asteroid', 2461200.5, 1.4582437168, 0.2228779628, 10.8285441031, 304.2679713351, 178.9181319136, 62.5114550199, 643.1963890928, 16.84, 5.27, 14.8, 0.28, 0xd5c2b2,
      'NEAR Shoemaker landed on Eros in 2001. Rotate the model to see the narrow waist.'],
    ['Bennu', 'Asteroid', horizonsEpoch, 1.12599000686509, 0.203694590837364, 6.032844145249296, 1.968709536577289, 66.41044379803537, 301.2865775321327, 436.4155645947022, 0.48444, 4.296061, 12.2, 0.23, 0xb5b5b5,
      'OSIRIS-REx returned a sample of this rubble pile to Earth in 2023.'],
    ['Halley', 'Comet', horizonsEpoch, 17.85891278452395, 0.967961854875671, 162.1617653940762, 59.49066227156327, 112.3892314940491, 190.1093624929431, 27566.45698443819, 11.0, null, 70, 0.28, 0xabeef6,
      'Halley travels around the Sun in the opposite direction to the planets. Its last close approach to the Sun was in 1986.'],
    ['67P', 'Comet', horizonsEpoch, 3.458760542962808, 0.6496988103385752, 3.867254438118702, 36.30454525701264, 22.22566845880604, 232.9237664266431, 2349.520132886516, 3.4, 12.76129, 18.6, 0.25, 0xb9c9ca,
      'Rosetta accompanied comet 67P/Churyumov–Gerasimenko around the Sun. Its nucleus has two lobes connected by a narrow neck.']
  ]

  // JPL mean satellite elements in each listed reference plane, J2000 except Nereid.
  // https://ssd.jpl.nasa.gov/sats/elem/ and https://ssd.jpl.nasa.gov/sats/phys_par/
  // Name, host, plane, a (km), e, inclination, node, argument, mean anomaly, period,
  // mean radius (km), color, caption.
  const moons: [string, string, string, number, number, number, number, number, number, number, number, number, string][] = [
    ['Moon', 'Earth', 'ecliptic', 384400, 0.0554, 5.16, 125.08, 318.15, 135.27, 27.322, 1737.4, 0xccccca,
      'Earth’s Moon always turns roughly the same face toward us. The dark plains are ancient lava flows.'],
    ['Phobos', 'Mars', 'Laplace', 9375, 0.015, 1.1, 169.2, 216.3, 189.7, 0.3187, 11.08, 0xc1a699,
      'Phobos circles Mars more than twice each Martian day.'],
    ['Deimos', 'Mars', 'Laplace', 23457, 0.0, 1.8, 54.3, 0.0, 205.0, 1.2625, 6.2, 0xd7c2ad,
      'Deimos is the smaller and more distant of the two Martian moons.'],
    ['Amalthea', 'Jupiter', 'Laplace', 181400, 0.003, 0.4, 282.9, 180.1, 310.6, 0.499918, 83.5, 0xb66e55,
      'Amalthea orbits closer to Jupiter than any of the four Galilean moons.'],
    ['Io', 'Jupiter', 'Laplace', 421800, 0.004, 0.0, 0.0, 49.1, 330.9, 1.762732, 1821.49, 0xecc857,
      'Tidal heating powers hundreds of volcanoes on Io.'],
    ['Europa', 'Jupiter', 'Laplace', 671100, 0.009, 0.5, 184.0, 45.0, 345.4, 3.525463, 1560.8, 0xe0bf99,
      'Long fractures cross an icy crust that likely hides a global ocean.'],
    ['Ganymede', 'Jupiter', 'Laplace', 1070400, 0.001, 0.2, 58.5, 198.3, 324.8, 7.155588, 2631.2, 0xbda789,
      'Ganymede is the largest moon in the solar system and has its own magnetic field.'],
    ['Callisto', 'Jupiter', 'Laplace', 1882700, 0.007, 0.3, 309.1, 43.8, 87.4, 16.69044, 2410.3, 0x978478,
      'Impact craters cover much of this ancient surface.'],
    ['Mimas', 'Saturn', 'Laplace', 186000, 0.02, 1.6, 66.2, 160.4, 275.3, 0.942422, 198.2, 0xcacbd0,
      'The enormous Herschel crater dominates one hemisphere.'],
    ['Enceladus', 'Saturn', 'Laplace', 238400, 0.005, 0.0, 0.0, 119.5, 57.0, 1.370218, 252.1, 0xe9faff,
      'Jets of water vapor and ice erupt from fractures near the south pole.'],
    ['Tethys', 'Saturn', 'Laplace', 295000, 0.001, 1.1, 273.0, 335.3, 0.0, 1.887802, 531.1, 0xc7c8ca,
      'A vast canyon called Ithaca Chasma stretches across Tethys.'],
    ['Dione', 'Saturn', 'Laplace', 377700, 0.002, 0.0, 0.0, 116.0, 212.0, 2.736916, 561.4, 0xb7bcc6,
      'Bright ice cliffs trace fractures across Dione’s surface.'],
    ['Rhea', 'Saturn', 'Laplace', 527200, 0.001, 0.3, 133.7, 44.3, 31.5, 4.517503, 763.5, 0xcbcccd,
      'Rhea is the second largest moon of Saturn, after Titan.'],
    ['Titan', 'Saturn', 'Laplace', 1221900, 0.029, 0.3, 78.6, 78.3, 11.7, 15.945448, 2574.76, 0xefb155,
      'A high layer of hydrocarbon haze hides Titan’s water-ice crust. Switch to 938 nm to see the dark equatorial dunes and northern seas through the haze.'],
    ['Hyperion', 'Saturn', 'Laplace', 1481500, 0.105, 0.6, 87.1, 214.0, 122.9, 21.276658, 135.0, 0xb09c89,
      'Hyperion tumbles chaotically. Its porous surface is pitted with deep craters.'],
    ['Iapetus', 'Saturn', 'Laplace', 3561700, 0.028, 7.6, 86.5, 254.5, 74.8, 79.331002, 734.3, 0xcabba2,
      'Rotate Iapetus to compare its dark leading side with its much brighter trailing side.'],
    ['Phoebe', 'Saturn', 'Laplace', 12929400, 0.164, 175.2, 192.7, 240.3, 308.0, 550.30391, 106.5, 0x998b80,
      'Phoebe follows a distant, retrograde orbit around Saturn.'],
    ['Miranda', 'Uranus', 'equatorial', 129846, 0.001, 4.4, 100.9, 154.8, 73.0, 1.413479, 235.8, 0xb3ada8,
      'Miranda has a patchwork of canyons, ridges and giant cliffs.'],
    ['Ariel', 'Uranus', 'equatorial', 190929, 0.001, 0.0, 0.0, 9.6, 193.5, 2.520379, 578.9, 0xb8b4ae,
      'Valleys and faults cut through the surface of this icy moon.'],
    ['Umbriel', 'Uranus', 'equatorial', 265986, 0.004, 0.1, 174.8, 183.4, 253.0, 4.144177, 584.7, 0x797778,
      'Umbriel is the darkest of the five large Uranian moons.'],
    ['Titania', 'Uranus', 'equatorial', 436298, 0.002, 0.1, 29.5, 184.0, 68.1, 8.705869, 788.9, 0xc2b29e,
      'Titania is the largest of the moons of Uranus.'],
    ['Oberon', 'Uranus', 'equatorial', 583511, 0.002, 0.1, 76.8, 132.2, 143.6, 13.463237, 761.4, 0xaea5a1,
      'Oberon circles outside the orbits of the other four large Uranian moons.'],
    ['Proteus', 'Neptune', 'equatorial', 117700, 0.001, 0.6, 355.5, 357.2, 297.4, 1.1229, 208.0, 0x9d9893,
      'Proteus has a distinctly irregular shape despite being over 400 km across.'],
    ['Triton', 'Neptune', 'equatorial', 354800, 0.0, 157.3, 177.7, 0.0, 63.0, 5.8792, 1352.6, 0xedc5b8,
      'Triton orbits in the opposite direction to Neptune’s rotation. Voyager 2 saw dark plumes above its surface.'],
    ['Nereid', 'Neptune', 'ecliptic', 5513900, 0.751, 5.1, 319.5, 296.8, 318.5, 360.133039, 170.0, 0xa9a8a3,
      'Look at the difference between the nearest and farthest points on this very eccentric orbit.'],
    ['Charon', 'Pluto', 'equatorial', 19600, 0.0, 0.0, 0.0, 0.0, 304.1, 6.387222, 606.0, 0xb5a79f,
      'Pluto and Charon always show each other the same face.'],
    ['Styx', 'Pluto', 'equatorial', 43200, 0.025, 0.0, 0.0, 322.5, 358.1, 20.16, 5.2, 0xaaa298,
      'Styx is the innermost of Pluto’s four small outer moons.'],
    ['Nix', 'Pluto', 'equatorial', 49300, 0.015, 0.0, 0.0, 31.4, 338.2, 24.85, 18.0, 0xe8e3d8,
      'New Horizons photographed a reddish patch on the elongated surface of Nix.'],
    ['Kerberos', 'Pluto', 'equatorial', 58300, 0.01, 0.4, 314.3, 32.1, 276.1, 32.17, 6.0, 0xb7b6b2,
      'Kerberos has two lobes that may have formed when two smaller objects merged.'],
    ['Hydra', 'Pluto', 'equatorial', 65200, 0.009, 0.3, 114.3, 139.3, 335.0, 38.2, 18.5, 0xe0e0da,
      'Hydra is the outermost known moon of Pluto.']
  ]

  // The original table supplies the mean axis, eccentricity and frequency
  // hint. A precessing ellipse's anomaly rate alone cannot carry the phase.
  function fittedElements (name: string, a: number, e: number) {
    const [tilt, node, argument, mean, period] = MoonFits[name]
    return { epochJD: horizonsEpoch, a, e, tilt, node, argument, mean, period }
  }

  const appearance = Appearance
  const axes: Record<string, number[]> = {
    Ceres: [0.92, 1], Nix: [0.58, 0.68], Styx: [0.5, 0.59],
    Hydra: [0.57, 0.79], Kerberos: [0.55, 0.57], Halley: [0.54, 0.59],
    Nereid: [0.88, 0.92]
  }

  function body (record: Omit<Specification, 'info' | 'equatorial' | 'polar' | 'obliquity'> & { facts: string, elements: import('./orbits.ts').Elements }) {
    const { name, diameter, facts } = record
    const [polar, depth] = axes[name] || [1, 1]
    return appearance.apply({
      ...record, polar, depth, equatorial: 1, obliquity: name === 'Pluto' ? 122.5 : 0,
      info: {
        facts, diameter: diameter ? '≈ ' + diameter.toLocaleString('en-US', { maximumFractionDigits: 3 }) + ' km' : 'Size unavailable'
      }
    })
  }

  // Measured spin periods, independent of the orbital elements. See ATTRIBUTION.md.
  const rotationHours: Record<string, number> = {
    Phoebe: 9 + 16 / 60, Nereid: 11.594,
    Styx: 3.24 * 24, Nix: 1.829 * 24, Kerberos: 5.31 * 24, Hydra: .4295 * 24
  }
  const extra = SatelliteOrbits
  const notes: Record<string, string> = {
    Pan: 'A tall equatorial ridge gives Pan its distinctive outline. Material from Saturn’s rings has accumulated around its waist.',
    Atlas: 'A broad equatorial ridge of ring material surrounds a more rounded central body.',
    Daphnis: 'This tiny moon stirs waves in the edges of the Keeler Gap in Saturn’s rings.',
    Methone: 'Cassini images reveal an unusually smooth, egg-shaped moon with few visible impact scars.',
    'S/2009 S1': 'Cassini saw a shadow in Saturn’s B ring. It may trace material disturbed by an embedded moonlet. The circular radius is approximate and the orbital phase is illustrative.',
    'S/2009 S2': 'Cassini captured this feature in four images spanning about eight minutes. Its nature is uncertain. The JPL orbit is a prediction from a very short observation window.',
    'MK 2': 'Also called S/2015 (136472) 1. This preliminary orbit uses an illustrative orientation and starting position.',
    Namaka: 'Namaka follows the inner and more eccentric of Haumea’s two moon orbits.',
    Hiʻiaka: 'Hiʻiaka orbits farther from Haumea than Namaka does.',
    Dysnomia: 'Dysnomia follows a nearly circular orbit around Eris. ALMA thermal modeling gives a diameter of about 615 km (+60/−50 km).'
  }

  return [
    ...solar.map(([name, type, epochJD, a, e, tilt, node, argument, mean, period,
      diameter, spinHours, compactAxis, displayRadius, color, facts]) => body({
      name, type, diameter, spinHours, compactAxis, displayRadius, color, facts,
      elements: { epochJD, a, e, tilt, node, argument, mean, period }
    })),
    ...moons.map(([name, parent, plane, a, e, tilt, node, argument, mean, period, radius, color, facts]) => body({
      name, parent, plane: MoonFits[name] ? 'J2000 ecliptic' : plane, type: 'Moon', diameter: radius * 2, color, facts, spinHours: rotationHours[name],
      displayRadius: 0.26 + 0.62 * Math.sqrt(radius / 2632),
      elements: MoonFits[name]
        ? fittedElements(name, a, e)
        : { epochJD: 2451545, a, e, tilt, node, argument, mean, period }
    })),
    ...Object.entries(extra).flatMap(([parent, rows]) => rows.map(
      ([name, plane, epochJD, a, e, tilt, node, argument, mean, period, radius]) => body({
        name, parent, plane, type: 'Moon', simplified: true,
        diameter: radius ? 2 * radius : null,
        displayRadius: notes[name] && parent !== 'Saturn' ? 0.52 : 0.19,
        facts: notes[name] || `${name} follows a ${tilt > 90 ? 'retrograde' : 'prograde'} orbit relative to the ${plane} plane. The model shows its approximate orbit with an illustrative surface.${radius ? '' : ' Its displayed size is symbolic.'}`,
        elements: { epochJD: parent === 'Saturn' && epochJD === 2461041.5 ? horizonsEpoch : epochJD,
          a, e, tilt, node, argument, mean, period }
      })
    ))
  ]
})()

export { Catalog }
