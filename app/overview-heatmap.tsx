import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';

const monthNames = Array.from({ length: 12 }, (_, month) =>
  new Date(Date.UTC(2024, month)).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }));
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const monthLabel = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

const dayLabel = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
const daysInMonth = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
const heatLevel = (count: number, maximum: number) => maximum ? Math.ceil(count / maximum * 5) : 0;

type ActivityDay = { date: string; count: number };
type OverviewHeatmapProps = {
  monthlyActivity: ReadonlyMap<string, number>;
  dailyActivity: ActivityDay[];
  initialMonth?: string;
  activityLabel?: string;
  onViewActivity: (month: string) => void;
};

export function OverviewHeatmap({ monthlyActivity, dailyActivity, initialMonth, activityLabel = 'View daily activity', onViewActivity }: OverviewHeatmapProps) {
  const [month, setMonth] = useState<string | null>(() => initialMonth && monthlyActivity.has(initialMonth) ? initialMonth : null);
  const panel = useRef<HTMLElement>(null);
  const restoreFocusTo = useRef<string | null>(null);

  useLayoutEffect(() => {
    const heatmap = panel.current;
    if (!heatmap) return;
    const rows = heatmap.querySelectorAll('.overview-heat-months:not([aria-hidden]), .overview-heat-days > :is(.heat, .overview-heat-day-empty)');
    if (!rows.length || !('IntersectionObserver' in window)) return;
    heatmap.setAttribute('data-heat-pending', '');
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.25)) return;
      heatmap.removeAttribute('data-heat-pending');
      heatmap.setAttribute('data-heat-visible', '');
      observer.disconnect();
    }, { threshold: 0.25 });
    rows.forEach((row) => observer.observe(row));
    return () => {
      observer.disconnect();
      heatmap.removeAttribute('data-heat-pending');
      heatmap.removeAttribute('data-heat-visible');
    };
  }, [month]);

  useEffect(() => {
    if (!restoreFocusTo.current) return;
    panel.current?.querySelector<HTMLButtonElement>(restoreFocusTo.current)?.focus({ preventScroll: true });
    restoreFocusTo.current = null;
  }, [month]);

  const years = [...new Set([...monthlyActivity.keys()].map((key) => key.slice(0, 4)))];
  const monthMax = Math.max(0, ...monthlyActivity.values());
  const days = month ? dailyActivity.filter(({ date }) => date.startsWith(month)) : [];
  const byDay = new Map(days.map(({ date, count }) => [date, count]));
  const dayMax = Math.max(0, ...byDay.values());
  const firstDay = month ? new Date(`${month}-01T00:00:00Z`) : null;
  const numDays = firstDay ? daysInMonth(firstDay) : 0;

  return (
    <section className="panel overview-monthly-heatmap" ref={panel}>
      <div className="panel-heading">
        <div>
          <h2>{month ? monthLabel(month) : 'Activity heatmap'}</h2>
          <p>{month ? `${(monthlyActivity.get(month) ?? 0).toLocaleString()} transactions · UTC` : 'Select a month to see its daily activity.'}</p>
        </div>
        {month && (
          <button type="button" className="secondary overview-heat-back" onClick={() => {
            restoreFocusTo.current = `[data-heat-month="${month}"]`;
            setMonth(null);
          }}><ArrowLeft size={14} aria-hidden="true" /> Back to years</button>
        )}
      </div>
      {month && firstDay ? (
        <>
          <div className="overview-heat-days" aria-label={`Daily activity for ${monthLabel(month)}`}>
            {weekdays.map((weekday) => <span className="overview-heat-weekday" key={weekday} aria-hidden="true">{weekday}</span>)}
            {Array.from({ length: firstDay.getUTCDay() }, (_, index) => <span aria-hidden="true" key={`blank-${index}`} />)}
            {Array.from({ length: numDays }, (_, index) => {
              const day = index + 1;
              const date = `${month}-${String(day).padStart(2, '0')}`;
              const count = byDay.get(date);
              const position = index + firstDay.getUTCDay();
              const animationDelay = (position % 7 * 50 + Math.floor(position / 7) * 45) + 'ms';
              if (count === undefined) {
                return <span className="overview-heat-day-empty" key={date} style={{ animationDelay }} title="Outside available history">{day}</span>;
              }
              const label = `${dayLabel(date)}: ${count.toLocaleString()} transactions`;
              return (
                <span className={`heat level-${heatLevel(count, dayMax)}`} key={date} style={{ animationDelay }} title={label}>
                  <span aria-hidden="true">{day}</span>
                  <span className="sr-only">{label}</span>
                </span>
              );
            })}
          </div>
          <div className="overview-heat-selection">
            <span>0 transactions <i className="heat level-0" aria-hidden="true" />
              {dayMax > 0 && <><i className="heat level-5" aria-hidden="true" /> {dayMax.toLocaleString()} busiest day</>}
            </span>
            <button type="button" className="overview-evidence-link" onClick={() => onViewActivity(month)}>{activityLabel}</button>
          </div>
        </>
      ) : monthMax > 0 ? (
        <>
          <div className="overview-heat-months" aria-hidden="true">
            <span />{monthNames.map((name) => <span key={name}>{name}</span>)}
          </div>
          {years.map((year, row) => (
            <div className="overview-heat-months" key={year}>
              <span>{year}</span>
              {monthNames.map((name, index) => {
                const key = `${year}-${String(index + 1).padStart(2, '0')}`;
                const count = monthlyActivity.get(key);
                if (count === undefined) return <span key={name} />;
                const label = `${monthLabel(key)}: ${count.toLocaleString()} transactions`;
                return <button type="button" key={name} data-heat-month={key} style={{ animationDelay: (index * 55 + Math.min(row, 5) * 35) + 'ms' }} className={`heat level-${heatLevel(count, monthMax)}`} aria-label={label} title={label} onClick={() => {
                  restoreFocusTo.current = '.overview-heat-back';
                  setMonth(key);
                }} />;
              })}
            </div>
          ))}
        </>
      ) : <p className="overview-profile-empty">No monthly activity is available for this wallet.</p>}
    </section>
  );
}
