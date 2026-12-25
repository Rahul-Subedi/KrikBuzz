import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api';
import { useAuth } from '../context/AuthContext';

export default function ChatTab({ matchId = 'demo', messages, onOpenAuth }) {
  const { user, token } = useAuth();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSend = async (e) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;
    setError('');
    setSending(true);
    try {
      await apiFetch(`/api/matches/${matchId}/chat`, {
        method: 'POST',
        token,
        body: JSON.stringify({ text: trimmed }),
      });
      setText('');
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col h-[52vh] lg:h-[440px]">
      <div className="flex-1 overflow-y-auto space-y-2 pr-1" aria-live="polite">
        {messages.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-6">
            No messages yet. Say hi to fellow fans!
          </p>
        ) : (
          messages.map((m, idx) => (
            <div key={m._id || idx} className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-xs">
              <div className="flex items-center gap-1.5 mb-0.5">
                <span className="font-semibold text-emerald-400">{m.userName}</span>
                {m.userRole === 'admin' && (
                  <span className="text-[10px] px-1 rounded bg-amber-500/20 text-amber-300">Admin</span>
                )}
              </div>
              <p className="text-slate-200 break-words">{m.text}</p>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      {error && (
        <p role="alert" className="text-xs bg-red-500/20 text-red-300 p-2 rounded mt-2">
          {error}
        </p>
      )}

      <form onSubmit={handleSend} className="flex gap-2 mt-3">
        <input
          type="text"
          aria-label="Chat message"
          maxLength={300}
          placeholder={user ? 'Cheer your team...' : 'Log in to chat'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="flex-1 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs focus:outline-none focus:border-emerald-400"
        />
        <button
          type="submit"
          disabled={sending}
          className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold disabled:opacity-50"
        >
          {user ? 'Send' : 'Login'}
        </button>
      </form>
      <p className="text-[10px] text-slate-500 mt-1">
        Rate limit: 5 messages / 10s • AI moderated
      </p>
    </div>
  );
}
