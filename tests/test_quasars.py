"""Run with python -m unittest discover -s tests -p test_quasars.py."""
import unittest
import numpy as np
from tools.build_horizon import select_quasars


class Selection(unittest.TestCase):
    def test_stable_selection_and_flag_cuts(self):
        rows = np.array([
            ('a', 1, 1, 0.5), ('b', 1, 4, 2.), ('c', 2, 3, 1.), ('d', 1, 0, 0.),
            ('e', 1, 3, 7.2), ('f', 1, 0, 0.2), ('g', 1, 3, 7.1), ('h', 1, 30, 2.3),
            ('i', 1, 50, 4.), ('j', 1, 3, np.nan)
        ], dtype=[('SDSS_NAME', 'U1'), ('IS_QSO_FINAL', 'i2'), ('CLASS_PERSON', 'i2'), ('Z', 'f8')])
        self.assertEqual(set(rows['SDSS_NAME'][select_quasars(rows, 3)]), set('fgh'))
        reverse = rows[::-1]
        np.testing.assert_array_equal(rows[select_quasars(rows, 2)], reverse[select_quasars(reverse, 2)])
        with self.assertRaises(ValueError):
            select_quasars(rows, 4)
        rows[-3]['SDSS_NAME'] = 'g'
        with self.assertRaises(ValueError):
            select_quasars(rows, 2)
