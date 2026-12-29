import { Directive, computed, inject, signal } from '@angular/core';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { AdminAccessService, AdminArea } from '../../../../core/services/admin-access.service';
import { DialogService } from '../../../../core/services/dialog.service';
import {
  HayaiDoctorsService,
  HdLookup,
  HdLookupList,
  HdLookups,
  HdSpecialty,
  hdErrorCode,
  hdMessage
} from '../../../../core/services/hayai-doctors.service';

/**
 * What every HAYAI Doctors screen shares: the lookups (loaded once), the
 * bilingual names the API sends, the area's manage flag, and the error
 * codes the contract names.
 */
@Directive()
export abstract class HdPage {
  protected i18n = inject(I18nService);
  protected access = inject(AdminAccessService);
  protected svc = inject(HayaiDoctorsService);
  protected dialog = inject(DialogService);

  /** The area this screen writes in. Coordination overrides it. */
  protected area: AdminArea = 'hayai_doctors';

  readonly canManage = computed(() => this.access.can(this.area, 'manage'));
  readonly lookups = signal<HdLookups>({});

  readonly days = [0, 1, 2, 3, 4, 5, 6];

  /** The back link's arrow points the way the page reads. */
  readonly back = computed(() => this.i18n.isRtl() ? '→' : '←');

  constructor() {
    this.svc.lookups().subscribe({
      next: l => this.lookups.set(l ?? {}),
      error: () => this.svc.resetLookups()
    });
  }

  list(name: HdLookupList): HdLookup[] {
    return this.lookups()[name] ?? [];
  }

  /** `name_ar` on the Arabic screen, `name_en` otherwise, either as a fallback. */
  pick(row: object | null | undefined, field = 'name'): string {
    if (!row) return '';
    const r = row as Record<string, unknown>;
    const ar = String(r[`${field}_ar`] ?? '').trim();
    const en = String(r[`${field}_en`] ?? '').trim();
    const plain = String(r[field] ?? '').trim();
    return (this.i18n.lang() === 'ar' ? (ar || en) : (en || ar)) || plain;
  }

  /** A lookup key in the screen's language, or the key itself. */
  lk(name: HdLookupList, key: string | null | undefined): string {
    if (!key) return '—';
    const hit = this.list(name).find(x => x.key === key);
    return hit ? this.pick(hit) : key;
  }

  /**
   * The API's `*_label` is English-only on some rows; the lookup has both
   * languages, so it wins when it knows the key.
   */
  label(name: HdLookupList, key: string | null | undefined, apiLabel?: string | null): string {
    if (!key) return '—';
    const hit = this.list(name).find(x => x.key === key);
    return hit ? this.pick(hit) : (apiLabel || key);
  }

  dayName(d: number): string {
    return 'hd.day.' + d;
  }

  /** Prices come as strings (`"100"`); a numeric string counts as a number. */
  num(v: number | string | null | undefined): string {
    const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
    return typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('en') : '—';
  }

  /** Cairo `"Y-m-d H:i"` as sent; a trailing `:ss` or ISO `T` is trimmed. */
  when(v: string | null | undefined): string {
    if (!v) return '—';
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(v);
    // Left-to-right isolate: inside an Arabic sentence the date keeps its order.
    return '\u2066' + (m ? `${m[1]} ${m[2]}` : v) + '\u2069';
  }

  /**
   * The message for a refusal: our own sentence for the codes the contract
   * names, the server's otherwise.
   */
  errorText(err: unknown, fallback = 'hd.err.generic'): string {
    const code = hdErrorCode(err);
    if (code) {
      const key = 'hd.code.' + code;
      const t = this.i18n.translate(key);
      if (t !== key) return key;
    }
    if ((err as { status?: number })?.status === 403) return 'hd.err.forbidden';
    return hdMessage(err, fallback);
  }

  async fail(err: unknown, title = 'hd.err.title'): Promise<void> {
    await this.dialog.error(title, this.errorText(err));
  }

  // ------------------------------------------------ specialties by id / key

  /**
   * For the "which specialty" selects and names on the 1B screens. The list
   * is `hayai_doctors.view`; an admin with only the content, support or
   * coordination area gets ids instead of names, and a number box.
   */
  readonly specs = signal<HdSpecialty[]>([]);
  readonly specsFailed = signal(false);

  loadSpecs(): void {
    if (!this.access.can('hayai_doctors')) { this.specsFailed.set(true); return; }
    this.svc.specialties().subscribe({
      next: l => this.specs.set(l ?? []),
      error: () => this.specsFailed.set(true)
    });
  }

  /** null = every specialty. */
  specName(id: number | null | undefined): string {
    if (id === null || id === undefined) return this.i18n.translate('hd.all_specialties');
    const s = this.specs().find(x => x.id === id);
    return s ? this.pick(s) : '#' + id;
  }

  specNameByKey(v: string | { key: string; name_en?: string; name_ar?: string } | null | undefined): string {
    if (!v) return '—';
    if (typeof v !== 'string') return this.pick(v) || v.key;
    const s = this.specs().find(x => x.key === v);
    return s ? this.pick(s) : v;
  }

  // ------------------------------------------------------------ 1C helpers

  /** 1234.5 → "1,234.50 EGP" (ج.م in Arabic), kept left-to-right inside Arabic text. */
  money(v: number | string | null | undefined, currency = 'EGP'): string {
    if (v === null || v === undefined || v === '') return '—';
    const n = Number(v);
    if (!isFinite(n)) return '—';
    const cur = currency === 'EGP' && this.i18n.lang() === 'ar' ? 'ج.م' : currency;
    const s = n.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return '⁦' + `${s} ${cur}` + '⁩';
  }

  /** A percentage the API sends as a number, or "—". */
  pct(v: number | null | undefined): string {
    return typeof v === 'number' && isFinite(v) ? '⁦' + (Math.round(v * 100) / 100) + '%⁩' : '—';
  }

  /** A reason the contract wants between 2 and 1000 characters; null when cancelled. */
  async askReason(opts: { title: string; text?: string; confirmText?: string; danger?: boolean; params?: Record<string, string | number>; optional?: boolean }): Promise<string | null> {
    const v = await this.dialog.prompt({
      title: opts.title, text: opts.text, inputType: 'textarea', confirmText: opts.confirmText, danger: opts.danger,
      required: !opts.optional, minLength: 2, minLengthText: 'hd.err.reason_min', maxLength: 1000, params: opts.params
    });
    return v === null ? null : v.trim();
  }

  /** 90 → "1h 30m" (Arabic: "1س 30د"). Minutes stay the unit the API uses. */
  mins(n: number | null | undefined): string {
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    const ar = this.i18n.lang() === 'ar';
    const [d, h, m] = [Math.floor(n / 1440), Math.floor((n % 1440) / 60), n % 60];
    const parts: string[] = [];
    if (d) parts.push(d + (ar ? 'ي' : 'd'));
    if (h) parts.push(h + (ar ? 'س' : 'h'));
    if (m || !parts.length) parts.push(m + (ar ? 'د' : 'm'));
    return '⁦' + parts.join(' ') + '⁩';
  }
}

/** Template, rule and pathway keys: dots allowed (`nutrition.breakfast_plan`). */
export const DOT_KEY = /^[a-z0-9_.]+$/;
/** Option, question and button keys. */
export const OPTION_KEY = /^[a-z0-9_]+$/;

/** Deep equality for the plain JSON values a form diff compares. */
export function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A stable id for `client_message_id`: retries of the same send are stored once. */
export function clientId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return 'web-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/** Free text → the trimmed value, or null when empty. */
export function textOrNull(v: string | null | undefined): string | null {
  const t = (v ?? '').trim();
  return t ? t : null;
}

/** A number box → null when empty, NaN when not a whole number. */
export function intOrNull(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(String(v).trim());
  return Number.isInteger(n) ? n : NaN;
}

/** `lower_snake` keys, as the API requires for specialty and document keys. */
export const SNAKE_KEY = /^[a-z][a-z0-9_]*$/;

/** Question, chip and medical-update keys: a letter first (`^[a-z][a-z0-9_]{0,n}$`). */
export const LETTER_KEY = /^[a-z][a-z0-9_]*$/;

/** Today in Cairo as `Y-m-d`, moved by `days`. Read from the time zone, since Egypt has summer time again. */
export function cairoDay(days = 0): string {
  const now = new Date(Date.now() + days * 86400e3);
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return new Date(now.getTime() + 2 * 3600e3).toISOString().slice(0, 10);
  }
}

/** A number box → number, null when empty, NaN when not a number. Decimals allowed. */
export function numOrNull(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(String(v).trim());
  return isFinite(n) ? n : NaN;
}

/**
 * The first 422 message for a field path or anything under it
 * (`default_tasks.2` finds `default_tasks.2.title`).
 */
export function fieldErr(errors: Record<string, string>, key: string): string | null {
  if (errors[key]) return errors[key];
  const hit = Object.keys(errors).find(k => k.startsWith(key + '.'));
  return hit ? errors[hit] : null;
}
