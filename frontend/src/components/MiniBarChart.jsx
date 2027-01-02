/**
 * Small dependency-free bar chart for the weekly session trend. Each bar
 * stacks the flagged sessions (red) on top of the clean ones (teal), scaled
 * against the busiest day, with the day's session count printed above it.
 */
export default function MiniBarChart({ data }) {
  if (!data || !data.length) return <div className="empty-state">No activity yet this week</div>;

  const max = Math.max(...data.map((d) => d.sessions), 1);

  return (
    <div>
      <div className="mini-bar-chart">
        {data.map((d) => {
          const total = Math.max((d.sessions / max) * 100, 2);
          const flaggedShare = d.sessions ? (d.flagged / d.sessions) * total : 0;
          const cleanShare = total - flaggedShare;
          const label = new Date(d.date).toLocaleDateString(undefined, { weekday: 'short' });

          return (
            <div className="bar-col" key={d.date} title={`${d.date}: ${d.sessions} sessions, ${d.flagged} flagged`}>
              <span className="bar-value">{d.sessions}</span>
              <div className="bar-stack">
                <div className="bar" style={{ height: `${cleanShare}%` }} />
                {flaggedShare > 0 && <div className="bar flagged-overlay" style={{ height: `${flaggedShare}%` }} />}
              </div>
              <span className="bar-label">{label}</span>
            </div>
          );
        })}
      </div>
      <div className="chart-legend" style={{ marginTop: 12 }}>
        <span><i style={{ background: 'var(--color-primary)' }} />Normal sessions</span>
        <span><i style={{ background: 'var(--color-danger)' }} />Flagged sessions</span>
      </div>
    </div>
  );
}
