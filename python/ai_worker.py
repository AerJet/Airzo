import json
import os
import sys
import urllib.error
import urllib.request
from typing import Any

MAX_INPUT_CHARS = 16000
DEFAULT_MODEL = 'llama-3.1-8b-instant'


class MarkingError(ValueError):
    pass


def validate_marking_input(question_paper: Any, mark_scheme: Any, answers: Any) -> tuple[str, str, str]:
    values = []
    for name, value in [('question paper', question_paper), ('mark scheme', mark_scheme), ('answers', answers)]:
        if not isinstance(value, str):
            raise MarkingError(f'{name} must be text.')
        cleaned = value.strip()
        if not cleaned:
            raise MarkingError(f'{name} is required.')
        if len(cleaned) > MAX_INPUT_CHARS:
            raise MarkingError(f'{name} must be {MAX_INPUT_CHARS:,} characters or fewer.')
        values.append(cleaned)
    return values[0], values[1], values[2]


def parse_marking_response(content: Any) -> list[dict[str, Any]]:
    if isinstance(content, str):
        try:
            parsed = json.loads(content)
        except json.JSONDecodeError as error:
            raise MarkingError('AI marking response was not valid JSON.') from error
    else:
        parsed = content
    if not isinstance(parsed, dict) or not isinstance(parsed.get('results'), list) or not parsed['results']:
        raise MarkingError('AI marking response did not contain results.')
    results = []
    for index, result in enumerate(parsed['results']):
        if not isinstance(result, dict):
            raise MarkingError(f'Marking result {index + 1} was invalid.')
        try:
            max_mark = max(1, int(result.get('max') or 1))
            awarded = min(max_mark, max(0, int(result.get('awarded') or 0)))
        except (TypeError, ValueError) as error:
            raise MarkingError(f'Marking result {index + 1} had invalid marks.') from error
        results.append({
            'question': str(result.get('question') or f'Question {index + 1}'),
            'awarded': awarded,
            'max': max_mark,
            'feedback': str(result.get('feedback') or ''),
            'modelAnswer': str(result.get('modelAnswer') or ''),
        })
    return results


def mark_with_groq(
    question_paper: Any,
    mark_scheme: Any,
    answers: Any,
    api_key: str | None = None,
    model: str | None = None,
) -> dict[str, list[dict[str, Any]]]:
    paper, scheme, student_answers = validate_marking_input(question_paper, mark_scheme, answers)
    key = api_key or os.environ.get('GROQ_API_KEY')
    if not key:
        raise MarkingError('GROQ_API_KEY is not configured.')
    payload = {
        'model': model or os.environ.get('GROQ_MODEL') or DEFAULT_MODEL,
        'temperature': 0.1,
        'response_format': {'type': 'json_object'},
        'messages': [
            {
                'role': 'system',
                'content': 'You assist a teacher with marking. Compare student answers with the supplied mark scheme. Return ONLY JSON of the form {"results":[{"question":"...","awarded":0,"max":1,"feedback":"...","modelAnswer":"..."}]}. Award only marks supported by the mark scheme, keep awarded between zero and max, and give concise feedback plus the expected marking point.',
            },
            {
                'role': 'user',
                'content': f'QUESTION PAPER:\n{paper}\n\nMARK SCHEME:\n{scheme}\n\nSTUDENT ANSWERS:\n{student_answers}',
            },
        ],
    }
    request = urllib.request.Request(
        'https://api.groq.com/openai/v1/chat/completions',
        data=json.dumps(payload).encode('utf-8'),
        headers={'Content-Type': 'application/json', 'Authorization': f'Bearer {key}'},
        method='POST',
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            data = json.loads(response.read().decode('utf-8'))
    except urllib.error.HTTPError as error:
        raise MarkingError('AI marking request failed.') from error
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as error:
        raise MarkingError('AI marking service is unavailable.') from error
    try:
        content = data['choices'][0]['message']['content']
    except (KeyError, IndexError, TypeError) as error:
        raise MarkingError('AI marking response was invalid.') from error
    return {'results': parse_marking_response(content)}


def main() -> None:
    try:
        payload = json.load(sys.stdin)
        if not isinstance(payload, dict):
            raise MarkingError('Request body must be a JSON object.')
        result = mark_with_groq(payload.get('questionPaper'), payload.get('markScheme'), payload.get('answers'))
    except (MarkingError, json.JSONDecodeError) as error:
        json.dump({'error': str(error)}, sys.stdout)
        raise SystemExit(1)
    json.dump(result, sys.stdout)


if __name__ == '__main__':
    main()
