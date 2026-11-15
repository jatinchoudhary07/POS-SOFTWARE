import { Percent, Tag, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { Bill, DiscountRequest } from '../api/types';
import { parsePercentToBps, parseRupeesToPaise } from '../lib/amounts';
import { cx } from '../lib/cx';
import { formatPaise } from '../lib/money';
import { Button } from './ui/Button';
import { inputClass } from './ui/fields';
import { SegmentedControl } from './ui/SegmentedControl';

type Kind = 'PERCENT' | 'AMOUNT';

/**
 * The discount button on the bill. One number box with a % / ₹ switch inside it: up to 100 it can be either, anything
 * above 100 can only be rupees (a percentage over 100 makes no sense), so the switch moves to ₹ by itself.
 * The reason is optional here (the bill keeps "Discount" when it is left empty).
 */
export function DiscountEditor({ bill, disabled, onApply }: { bill: Bill; disabled: boolean; onApply: (d: DiscountRequest) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>('PERCENT');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const number = Number(value.replace(/[₹%,\s]/g, ''));
  const tooBigForPercent = Number.isFinite(number) && number > 100;
  const effective: Kind = tooBigForPercent ? 'AMOUNT' : kind;
  const parsed = effective === 'PERCENT' ? parsePercentToBps(value) : parseRupeesToPaise(value);
  // What the discount comes to on this bill, shown while typing.
  const preview = parsed ? (effective === 'PERCENT' ? Math.round((bill.subtotalPaise * parsed) / 10_000) : parsed) : 0;

  function close() {
    setOpen(false);
    setValue('');
    setReason('');
    setError(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!parsed) return setError(effective === 'PERCENT' ? 'Enter a percentage like 10 or 12.5' : 'Enter an amount like 50 or 49.50');
    if (preview >= bill.subtotalPaise) return setError('The discount must be less than the bill subtotal');
    setBusy(true);
    const why = reason.trim().length >= 3 ? reason.trim() : 'Discount';
    const ok = await onApply(effective === 'PERCENT' ? { type: 'PERCENT', bps: parsed, reason: why } : { type: 'AMOUNT', paise: parsed, reason: why });
    setBusy(false);
    if (ok) close();
  }

  if (bill.discount.type !== 'NONE') {
    return (
      <Button size="sm" variant="plain" icon={X} disabled={disabled} onClick={() => void onApply({ type: 'NONE' })}>
        Remove discount
      </Button>
    );
  }
  if (!open) {
    return (
      <Button size="sm" variant="secondary" icon={Percent} disabled={disabled} onClick={() => setOpen(true)} aria-label="Add discount">
        Discount
      </Button>
    );
  }
  return (
    <form onSubmit={submit} className="w-full animate-enter space-y-2.5 rounded-control bg-subtle p-3">
      <div className="flex items-center gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">Discount amount</span>
          <input
            autoFocus
            inputMode="decimal"
            value={value}
            onChange={(e) => {
              const v = e.target.value;
              setValue(v);
              setError(null);
              // Over 100 can only be rupees; stay on rupees even if the number is then edited back down.
              if (Number(v.replace(/[₹%,\s]/g, '')) > 100) setKind('AMOUNT');
            }}
            placeholder={effective === 'PERCENT' ? 'e.g. 10' : 'e.g. 50'}
            className={cx(inputClass, 'h-10')}
          />
        </label>
        <SegmentedControl
          label="Discount type"
          className="w-28 shrink-0"
          value={effective}
          onChange={setKind}
          segments={[
            { value: 'PERCENT', label: '%', disabled: tooBigForPercent },
            { value: 'AMOUNT', label: '₹' },
          ]}
        />
      </div>
      <label className="block">
        <span className="sr-only">Reason for discount (optional)</span>
        <input value={reason} maxLength={100} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" className={cx(inputClass, 'h-9')} />
      </label>
      {tooBigForPercent && <p className="text-xs text-ink-2">Over 100 can only be a rupee amount.</p>}
      {error && <p className="text-sm font-medium text-danger">{error}</p>}
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1 text-sm font-semibold tabular-nums text-ink-2">
          <Tag size={14} aria-hidden /> {preview > 0 ? `−${formatPaise(preview)}` : ''}
        </span>
        <span className="flex gap-2">
          <Button size="sm" variant="plain" onClick={close}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" type="submit" loading={busy}>
            Apply
          </Button>
        </span>
      </div>
    </form>
  );
}
