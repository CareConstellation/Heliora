'use client';

import { useState } from 'react';
import { Search, History } from 'lucide-react';
import { resolveInputAddress, federationErrorMessage } from '@/lib/federationInput';

export interface LookupEntry {
  query: string;
  publicKey: string;
}

export const RECENT_LOOKUP_LIMIT = 5;

/** Adds an entry to the front of the recent list, dropping duplicates and capping the length. */
export function pushRecent(list: LookupEntry[], entry: LookupEntry, limit = RECENT_LOOKUP_LIMIT): LookupEntry[] {
  return [entry, ...list.filter((item) => item.query !== entry.query)].slice(0, limit);
}

interface PatientLookupProps {
  /** Verifies that the signed-in doctor holds an active access grant for a public key. */
  checkAccess?: (publicKey: string) => Promise<boolean>;
}

export default function PatientLookup({ checkAccess }: PatientLookupProps) {
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LookupEntry | null>(null);
  const [access, setAccess] = useState<'unknown' | 'granted' | 'denied'>('unknown');
  const [recent, setRecent] = useState<LookupEntry[]>([]);

  const runLookup = async (text: string) => {
    setBusy(true);
    setError(null);
    setAccess('unknown');
    try {
      const resolved = await resolveInputAddress(text);
      if (!resolved) {
        setResult(null);
        setError('Enter a Stellar public key or a user*heliora.io federation address.');
        return;
      }
      const entry: LookupEntry = { query: text.trim(), publicKey: resolved.publicKey };
      setResult(entry);
      setRecent((list) => pushRecent(list, entry));
      if (checkAccess) {
        setAccess((await checkAccess(entry.publicKey)) ? 'granted' : 'denied');
      }
    } catch (err) {
      setResult(null);
      setError(federationErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="rounded-[14px] p-5"
      style={{ background: 'var(--bg-card)', border: '1px solid rgba(255,255,255,.07)' }}
    >
      <h2 className="text-sm font-semibold text-text-1 flex items-center gap-2">
        <Search className="w-4 h-4 text-brand" />
        Quick patient lookup
      </h2>
      <form
        className="flex gap-2 mt-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (query.trim()) runLookup(query);
        }}
      >
        <input
          className="input text-xs py-1.5 flex-1"
          placeholder="user*heliora.io or G... public key"
          aria-label="Patient federation address or public key"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="submit" className="btn-primary text-xs" disabled={busy}>
          {busy ? 'Resolving…' : 'Look up'}
        </button>
      </form>
      {error && <p className="text-xs text-red-400 mt-2">{error}</p>}
      {result && (
        <div className="mt-3 text-xs text-text-2">
          <p className="break-all">Public key: {result.publicKey}</p>
          <p className="mt-1">
            Access:{' '}
            {access === 'unknown' && (checkAccess ? 'checking' : 'not verified')}
            {access === 'granted' && 'active'}
            {access === 'denied' && 'no active grant'}
          </p>
        </div>
      )}
      {recent.length > 0 && (
        <div className="mt-4">
          <p className="text-2xs text-text-3 flex items-center gap-1">
            <History className="w-3 h-3" /> Recent searches
          </p>
          <ul className="flex flex-wrap gap-2 mt-2">
            {recent.map((item) => (
              <li key={item.query}>
                <button type="button" className="btn-secondary text-2xs" onClick={() => { setQuery(item.query); runLookup(item.query); }}>
                  {item.query}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
