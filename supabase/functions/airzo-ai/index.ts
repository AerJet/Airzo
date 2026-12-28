import { createClient } from 'npm:@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const GROQ_API_KEY = Deno.env.get('GROQ_API_KEY')!;
const PYTHON_WORKER_URL = Deno.env.get('AIRZO_PYTHON_WORKER_URL');
const PYTHON_WORKER_TOKEN = Deno.env.get('AIRZO_WORKER_TOKEN');

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function extractJson(text: string, marker: string): string | null {
  const start = text.indexOf(marker);
  if (start === -1) return null;
  const objStart = text.indexOf('{', start);
  if (objStart === -1) return null;
  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = objStart; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(objStart, i + 1);
    }
  }
  return null;
}

async function generate(text: string, count: number) {
  if (!text || text.trim().length < 20) {
    return json({ error: 'Not enough text to generate cards from.' }, 400);
  }
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: 'llama-3.1-8b-instant',
      temperature: 0.3,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: `You generate study flashcards from study material. Return ONLY JSON of the form {"cards":[{"type":"qa","question":"...","answer":"..."}]}. Use "type":"qa" for question/answer pairs and "type":"cloze" for a sentence with exactly one [...] gap where "answer" is the missing text. Cover the key definitions, formulas and facts. Generate exactly ${count} cards.`,
        },
        { role: 'user', content: text.slice(0, 12000) },
      ],
    }),
  });
  const data = await res.json();
  if (!res.ok) return json({ error: data.error?.message || data.message || 'AI request failed.' }, 502);
  try {
    const parsed = JSON.parse(data.choices[0].message.content);
    return json({ cards: parsed.cards });
  } catch {
    return json({ error: 'Could not parse the AI response.' }, 502);
  }
}

async function transcript(url: string) {
  const id =
    /[?&]v=([\w-]{11})/.exec(url)?.[1] ||
    /youtu\.be\/([\w-]{11})/.exec(url)?.[1] ||
    /shorts\/([\w-]{11})/.exec(url)?.[1];
  if (!id) return json({ error: 'Could not parse that YouTube URL.' }, 400);

  const page = await fetch(`https://www.youtube.com/watch?v=${id}`, {
    headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'en' },
  }).then((r) => r.text());

  const raw = extractJson(page, 'ytInitialPlayerResponse');
  const player = raw ? JSON.parse(raw) : null;
  const tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
  if (!tracks?.length) {
    return json({ error: 'No captions available for this video.' }, 404);
  }
  const track = tracks.find((t: { languageCode: string }) => t.languageCode === 'en') || tracks[0];
  const captionRes = await fetch(`${track.baseUrl}&fmt=json3`);
  const captions = await captionRes.json();
  const text = (captions.events || [])
    .map((e: { segs?: { utf8?: string }[] }) => (e.segs || []).map((s) => s.utf8 || '').join(''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return json({ error: 'Transcript came back empty.' }, 502);
  return json({ text });
}

async function mark(questionPaper: string, markScheme: string, answers: string) {
  if (!questionPaper.trim() || !markScheme.trim() || !answers.trim()) {
    return json({ error: 'Question paper, mark scheme, and answers are required.' }, 400);
  }
  if ([questionPaper, markScheme, answers].some((value) => value.length > 16000)) {
    return json({ error: 'Each marking input must be 16,000 characters or fewer.' }, 413);
  }
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: 'llama-3.1-8b-instant',
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: `You assist a teacher with marking. Compare the student answers with the supplied mark scheme. Return ONLY JSON of the form {"results":[{"question":"...","awarded":0,"max":1,"feedback":"...","modelAnswer":"..."}]}. Use the question text from the paper, award only marks supported by the mark scheme, keep awarded between zero and max, and give concise feedback plus the expected marking point. Do not invent marks or claim to be a teacher.`,
        },
        { role: 'user', content: `QUESTION PAPER:\n${questionPaper}\n\nMARK SCHEME:\n${markScheme}\n\nSTUDENT ANSWERS:\n${answers}` },
      ],
    }),
  });
  const data = await res.json();
  if (!res.ok) return json({ error: data.error?.message || data.message || 'AI marking failed.' }, 502);
  try {
    const parsed = JSON.parse(data.choices[0].message.content);
    if (!Array.isArray(parsed.results) || !parsed.results.length) throw new Error('Missing results');
    const results = parsed.results.map((result: Record<string, unknown>, index: number) => {
      const max = Math.max(1, Number(result.max) || 1);
      const awarded = Math.min(max, Math.max(0, Number(result.awarded) || 0));
      return {
        question: String(result.question || `Question ${index + 1}`),
        awarded,
        max,
        feedback: String(result.feedback || ''),
        modelAnswer: String(result.modelAnswer || ''),
      };
    });
    return json({ results });
  } catch {
    return json({ error: 'Could not parse the AI marking response.' }, 502);
  }
}

async function markWithPython(questionPaper: string, markScheme: string, answers: string): Promise<Response | null> {
  if (!PYTHON_WORKER_URL) return null;
  const res = await fetch(`${PYTHON_WORKER_URL.replace(/\/$/, '')}/mark`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${PYTHON_WORKER_TOKEN || ''}`,
    },
    body: JSON.stringify({ questionPaper, markScheme, answers }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return json({ error: data.error || 'Python marking worker failed.' }, res.status);
  if (!Array.isArray(data.results)) return json({ error: 'Python marking worker returned invalid data.' }, 502);
  return json({ results: data.results });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const auth = req.headers.get('Authorization');
    if (!auth) return json({ error: 'Missing authorization.' }, 401);
    const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: auth } },
    });
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return json({ error: 'Invalid session.' }, 401);

    const { action, ...payload } = await req.json();
    if (action === 'mark') {
      const questionPaper = String(payload.questionPaper || '');
      const markScheme = String(payload.markScheme || '');
      const answers = String(payload.answers || '');
      const pythonResponse = await markWithPython(questionPaper, markScheme, answers);
      return pythonResponse || await mark(questionPaper, markScheme, answers);
    }
    if (action === 'generate') return await generate(payload.text, Number(payload.count) || 8);
    if (action === 'transcript') return await transcript(payload.url || '');
    return json({ error: 'Unknown action.' }, 400);
  } catch (e) {
    return json({ error: e.message || 'Unexpected error.' }, 500);
  }
});
