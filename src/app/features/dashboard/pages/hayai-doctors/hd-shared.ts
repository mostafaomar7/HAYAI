import { Directive, computed, inject, signal } from '@angular/core';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { AdminAccessService, AdminArea } from '../../../../core/services/admin-access.service';
import { DialogService } from '../../../../core/services/dialog.service';
import {
  HayaiDoctorsService,
  HdLookup,
  HdLookupList,
  HdLookups,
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

  num(v: number | null | undefined): string {
    return typeof v === 'number' ? v.toLocaleString('en') : '—';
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
