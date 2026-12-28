import unittest

from python.ai_worker import MarkingError, parse_marking_response, validate_marking_input


class MarkingWorkerTests(unittest.TestCase):
    def test_input_validation_trims_and_bounds_text(self):
        paper, scheme, answers = validate_marking_input('  Paper  ', ' Scheme ', ' Answers ')
        self.assertEqual((paper, scheme, answers), ('Paper', 'Scheme', 'Answers'))
        with self.assertRaises(MarkingError):
            validate_marking_input('', 'Scheme', 'Answers')
        with self.assertRaises(MarkingError):
            validate_marking_input('Paper', 'Scheme', None)
        with self.assertRaises(MarkingError):
            validate_marking_input('x' * 16001, 'Scheme', 'Answers')

    def test_response_parser_clamps_marks_and_preserves_feedback(self):
        results = parse_marking_response({
            'results': [
                {'question': 'One', 'awarded': 9, 'max': 2, 'feedback': 'Good', 'modelAnswer': 'Expected'},
                {'question': 'Two', 'awarded': -4, 'max': 3},
            ]
        })
        self.assertEqual(results[0]['awarded'], 2)
        self.assertEqual(results[0]['max'], 2)
        self.assertEqual(results[0]['feedback'], 'Good')
        self.assertEqual(results[1]['awarded'], 0)
        self.assertEqual(results[1]['modelAnswer'], '')

    def test_response_parser_rejects_missing_results(self):
        with self.assertRaises(MarkingError):
            parse_marking_response('{"results": []}')
        with self.assertRaises(MarkingError):
            parse_marking_response('not json')


if __name__ == '__main__':
    unittest.main()
