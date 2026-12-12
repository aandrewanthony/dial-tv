import { RefreshCw, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { cancelGuideLoad, guideProgressText, guideUpdatedText, refreshGuideNow, useGuide } from '../store/guide';

/**
 * Always-visible "Refresh guide" button with the guide's state next to it:
 * "Updated 2:14 PM · 79 of 90 channels", the download progress while loading, or the last error.
 * The guide still refreshes itself in the background (store/guide.ts#maybeAutoRefresh).
 */
export function GuideRefresh({ className = '' }: { className?: string }) {
  const g = useGuide(useShallow((s) => ({
    ready: s.ready, loaded: s.loaded, loading: s.loading, loadedAt: s.loadedAt, matched: s.matched, liveChannels: s.liveChannels, progress: s.progress, error: s.error,
  })));
  const prog = guideProgressText(g.progress);
  const pct = prog.fraction != null ? Math.round(prog.fraction * 100) : undefined;
  return (
    <div className={`guideRefresh ${g.loading ? 'busy' : ''} ${className}`} role="status" aria-label="Guide updates">
      <button className="guideRefreshBtn" onClick={() => void refreshGuideNow()} disabled={g.loading} title="Download the latest listings now">
        <RefreshCw className={g.loading ? 'spin' : ''} /> {g.loading ? `Refreshing${pct != null ? ` ${pct}%` : '…'}` : 'Refresh guide'}
      </button>
      <span className="guideRefreshText">
        {g.loading ? (
          <>
            <span className="guideRefreshBar" aria-hidden><i className={pct == null ? 'indet' : ''} style={pct != null ? { width: `${pct}%` } : undefined} /></span>
            <small>{prog.text || 'Connecting…'}</small>
          </>
        ) : (
          <>
            <small data-guide-status>{guideUpdatedText(g)}</small>
            {g.error && <small className="guideRefreshErr" title={g.error}>Last try failed: {g.error}</small>}
          </>
        )}
      </span>
      {g.loading && <button className="icon guideRefreshCancel" aria-label="Cancel guide refresh" onClick={cancelGuideLoad}><X /></button>}
    </div>
  );
}
