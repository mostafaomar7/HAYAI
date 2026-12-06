import { Pipe, PipeTransform, inject } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';

/**
 * Cairo wall-clock time, whatever the admin's computer is set to.
 *
 * Most of the dashboard prints dates in the browser's zone, which is Cairo for
 * nearly everyone. A scheduled broadcast is different: the admin picks "10:00"
 * and the server reads a time without an offset as Cairo time, so the picker
 * and every label next to it must be Cairo too, or a laptop left on another
 * zone schedules the message hours off. Egypt has summer time, so the offset
 * is not fixed and comes from `Intl`, never from a hard-coded `+02:00`.
 */
export const CAIRO_TZ = 'Africa/Cairo';

const PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: CAIRO_TZ,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

/** A moment as a `datetime-local` value (`YYYY-MM-DDTHH:mm`) in Cairo. */
export function cairoInputValue(when: string | Date | null | undefined): string {
  if (!when) return '';
  const d = when instanceof Date ? when : new Date(when);
  if (isNaN(d.getTime())) return '';
  const p: Record<string, string> = {};
  for (const part of PARTS.formatToParts(d)) p[part.type] = part.value;
  return `${p['year']}-${p['month']}-${p['day']}T${p['hour']}:${p['minute']}`;
}

/** Now, in Cairo, as a `datetime-local` value. */
export function cairoNowInput(): string {
  return cairoInputValue(new Date());
}

/**
 * A `datetime-local` value as the API takes it: `YYYY-MM-DD HH:mm`, no offset,
 * which the server reads as Cairo time. Null when the value is not one.
 */
export function cairoInputToApi(value: string): string | null {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? value.replace('T', ' ') : null;
}

/**
 * Where a picked Cairo time stands. The values share one fixed-width format,
 * so comparing the strings compares the times.
 */
export function cairoInputCheck(value: string): 'empty' | 'past' | 'too_far' | 'ok' {
  if (!cairoInputToApi(value)) return 'empty';
  if (value <= cairoNowInput()) return 'past';
  const yearAhead = new Date();
  yearAhead.setFullYear(yearAhead.getFullYear() + 1);
  if (value > cairoInputValue(yearAhead)) return 'too_far';
  return 'ok';
}

/**
 * `{{ iso | cairoDate }}`: date and time in Cairo, in the dashboard's
 * language. `'date'` drops the time. A missing value prints a dash.
 */
@Pipe({ name: 'cairoDate', standalone: true, pure: false })
export class CairoDatePipe implements PipeTransform {
  private i18n = inject(I18nService);
  private cache = new Map<string, Intl.DateTimeFormat>();

  transform(value: string | null | undefined, style: 'datetime' | 'date' = 'datetime'): string {
    if (!value) return '—';
    const d = new Date(value);
    if (isNaN(d.getTime())) return '—';
    const locale = this.i18n.lang() === 'ar' ? 'ar-EG' : 'en-GB';
    const key = `${locale}|${style}`;
    let fmt = this.cache.get(key);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat(locale, {
        timeZone: CAIRO_TZ,
        dateStyle: 'medium',
        ...(style === 'datetime' ? { timeStyle: 'short' as const } : {})
      });
      this.cache.set(key, fmt);
    }
    return fmt.format(d);
  }
}
