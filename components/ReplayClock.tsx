// Čas replaye v novém vzhledu: při krokování a skocích se číslice protočí.
// Za přehrávání jsou to obyčejné číslice: protáčení v liště nad grafem stálo u tří grafů kolem 10 snímků/s.
import { GlassCounter } from './at-glass/glassUi';

const TWO = { minimumIntegerDigits: 2 };
const two = (value: number) => String(value).padStart(2, '0');

export function ReplayClock({ value, playing }: { value: string; playing: boolean }) {
  const [hours, minutes] = value.split(':').map(Number);
  if (playing || !Number.isFinite(hours) || !Number.isFinite(minutes)) return <span data-replay-clock="">{value}</span>;
  return (
    <span data-replay-clock="" className="inline-flex items-center" aria-label={`${two(hours)}:${two(minutes)}`}>
      <GlassCounter value={hours} format={TWO} />
      <span aria-hidden="true">:</span>
      <GlassCounter value={minutes} format={TWO} />
    </span>
  );
}
