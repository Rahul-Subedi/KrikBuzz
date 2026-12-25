import { useState } from 'react';
import { apiFetch } from '../api';

const SUGGESTIONS = [
  'Who is the top scorer?',
  'Who is the top bowler?',
  'What is the current run rate?',
  'How many sixes and fours?',
];

export default function AskTab({ matchId = 'demo' }) {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');

  const SpeechRecognition =
    typeof window !== 'undefined' &&
    (window.SpeechRecognition || window.webkitSpeechRecognition);

  const ask = async (q) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setError('');
    setLoading(true);
    try {
      const data = await apiFetch(`/api/matches/${matchId}/ask`, {
        method: 'POST',
        body: JSON.stringify({ question: trimmed }),
      });
      setHistory((prev) => [{ q: trimmed, a: data.answer }, ...prev]);
      setQuestion('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleVoice = () => {
    if (!SpeechRecognition) {
      setError('Voice input is not supported in this browser.');
      return;
    }
    const rec = new SpeechRecognition();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onstart = () => setListening(true);
    rec.onend = () => setListening(false);
    rec.onerror = () => {
      setListening(false);
      setError('Could not capture voice. Please try again.');
    };
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript || '';
      setQuestion(transcript);
      if (transcript) ask(transcript);
    };
    rec.start();
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            onClick={() => ask(s)}
            disabled={loading}
            className="text-[11px] px-2.5 py-1 rounded-full bg-slate-900 border border-slate-700 hover:border-emerald-400 text-slate-300 transition"
          >
            {s}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
        className="flex gap-2"
      >
        <input
          type="text"
          aria-label="Ask the match"
          placeholder="Ask about score, batters, bowlers..."
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          className="flex-1 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs focus:outline-none focus:border-emerald-400"
        />
        {SpeechRecognition && (
          <button
            type="button"
            onClick={handleVoice}
            aria-label="Ask with voice"
            title="Ask with voice"
            className={`px-2.5 py-2 rounded-lg border text-xs ${
              listening
                ? 'bg-red-600/30 border-red-400 text-red-200 animate-pulse'
                : 'bg-slate-900 border-slate-700 hover:border-emerald-400 text-slate-200'
            }`}
          >
            🎤
          </button>
        )}
        <button
          disabled={loading}
          className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold disabled:opacity-50"
        >
          {loading ? '...' : 'Ask'}
        </button>
      </form>

      {error && (
        <p role="alert" className="text-xs bg-red-500/20 text-red-300 p-2 rounded">
          {error}
        </p>
      )}

      {history.length === 0 ? (
        <p className="text-xs text-slate-400">
          Answers are strictly grounded in this match&apos;s recorded ball-by-ball data.
        </p>
      ) : (
        <div className="space-y-2">
          {history.map((item, idx) => (
            <div key={idx} className="rounded-xl bg-slate-900 border border-slate-800 p-3 text-xs space-y-1">
              <p className="text-emerald-400 font-semibold">Q: {item.q}</p>
              <p className="text-slate-200">{item.a}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
