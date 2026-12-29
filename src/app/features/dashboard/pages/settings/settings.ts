import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import {
  PlatformSetting,
  SettingsService
} from '../../../../core/services/settings.service';
import { DialogService } from '../../../../core/services/dialog.service';
import { TPipe } from '../../../../core/i18n/t.pipe';
import { CanManageDirective } from '../../../../shared/directives/can-manage.directive';
import { I18nService } from '../../../../core/i18n/i18n.service';

interface SettingGroup {
  name: string;
  rows: PlatformSetting[];
}

/** Roughly what a monthly allowance buys, so the number means something. */
const TOKENS_PER_ANSWER = 1667;

/** P5 F: the discharge follow-up steps, `day:kind` pairs. */
const SCHEDULE_KEY = 'hayai_doctors.discharge_default_schedule';
const SCHEDULE_KINDS = ['confirm_receipt', 'symptom_survey', 'appointment_or_wound', 'progress_review', 'recovery_assessment'];

/**
 * `app_version.patient.force_update` -> `Patient · Force update`.
 *
 * Only ever used for a key nobody has translated yet. Two segments, because
 * the first is the group and the group is already the heading above.
 */
function humanise(key: string): string {
  const words = (s: string) =>
    s.replace(/[_-]+/g, ' ').replace(/^./, c => c.toUpperCase());
  const parts = key.split('.').filter(Boolean);
  return parts.slice(-2).map(words).join(' · ');
}

/**
 * The platform switches.
 *
 * Built from the rows the API returns, not from a list written here: a switch
 * added server-side appears on its own. The only per-type knowledge is which
 * control to draw.
 */
@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [CommonModule, CanManageDirective, TPipe],
  templateUrl: './settings.html',
  styleUrl: './settings.css'
})
export class Settings {
  private svc = inject(SettingsService);
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);

  loading = signal(true);
  saving = signal(false);
  loadError = signal<string | null>(null);
  formError = signal<string | null>(null);
  rows = signal<PlatformSetting[]>([]);
  /** key → edited value, holding only what the admin actually touched. */
  edits = signal<Record<string, unknown>>({});
  errors = signal<Record<string, string>>({});

  groups = computed<SettingGroup[]>(() => {
    const byGroup = new Map<string, PlatformSetting[]>();
    for (const row of this.rows()) {
      const list = byGroup.get(row.group) ?? [];
      list.push(row);
      byGroup.set(row.group, list);
    }
    return [...byGroup.entries()].map(([name, rows]) => ({ name, rows }));
  });

  dirtyCount = computed(() => Object.keys(this.edits()).length);

  /** A link such as `/dashboard/settings#hayai_doctors.cost_usd_rate_piastres` lands on its row. */
  focusKey = signal<string | null>(null);
  private route = inject(ActivatedRoute);

  constructor() {
    this.focusKey.set(this.route.snapshot.fragment || null);
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.loadError.set(null);
    this.svc.list().subscribe({
      next: rows => { this.rows.set(rows); this.edits.set({}); this.loading.set(false); this.scrollToFocus(); },
      error: () => { this.loadError.set('settings.load_failed'); this.loading.set(false); }
    });
  }

  // ------------------------------------------------------------ naming

  /**
   * The name to print for a group or a switch.
   *
   * Both are named by the API, which is the point of this page — a switch
   * added server-side appears here on its own. The cost is that it appears
   * before anyone has translated it, and until now that meant the page printed
   * `settings.key.app_version.patient.force_update` next to a control that
   * changes whether every patient is forced to update. Eleven of them at once,
   * which is what the QA round found.
   *
   * So an untranslated key is read rather than shown: the last two segments,
   * underscores opened out. `app_version.patient.force_update` becomes
   * "Patient · Force update" — not the wording somebody would choose, but a
   * sentence instead of a symbol, and the API's own description is printed
   * underneath it either way.
   */
  groupLabel(name: string): string {
    return this.label('settings.group.' + name, name);
  }

  /**
   * Our translated help line when we wrote one (the API's description is
   * English only), the API's otherwise.
   */
  descOf(row: PlatformSetting): string | null {
    const token = 'settings.desc.' + row.key;
    const t = this.i18n.translate(token);
    return t !== token ? t : row.description;
  }

  /** A second help line of ours, under the description (P5: `medical_tourism.tourists_only`). */
  extraOf(row: PlatformSetting): string | null {
    const token = 'settings.extra.' + row.key;
    const t = this.i18n.translate(token);
    return t !== token ? t : null;
  }

  /**
   * The discharge follow-up schedule is text the server never checks on save,
   * and one bad part makes it ignore the whole value at use. So the page is the
   * only check: the reason it would be ignored, or null (empty is the default).
   */
  scheduleProblem(row: PlatformSetting): string | null {
    if (row.key !== SCHEDULE_KEY) return null;
    const v = this.valueOf(row);
    const text = v === null || v === undefined ? '' : String(v).trim();
    if (!text) return null;
    const parts = text.split(',').map(p => p.trim());
    if (parts.length > 10) return 'settings.schedule.err.too_many';
    const seen = new Set<string>();
    for (const part of parts) {
      if (!/^\d{1,3}\s*:\s*[a-z_]+$/.test(part)) return 'settings.schedule.err.format';
      const [d, k] = part.split(':').map(x => x.trim());
      const day = Number(d);
      if (day < 1 || day > 90) return 'settings.schedule.err.day';
      if (!SCHEDULE_KINDS.includes(k)) return 'settings.schedule.err.kind';
      const pair = day + ':' + k;
      if (seen.has(pair)) return 'settings.schedule.err.repeat';
      seen.add(pair);
    }
    return null;
  }

  /**
   * The AI-allowance wording ("≈ N answers") is wrong for HAYAI Doctors numbers,
   * which are minutes, days, hours or piastres: those rows say their unit and
   * what an empty box means instead.
   */
  unitHint(row: PlatformSetting): string | null {
    const token = 'settings.unit.' + row.key;
    if (this.i18n.translate(token) === token) return null;
    const v = this.valueOf(row);
    const empty = v === null || v === undefined || v === '';
    if (empty) return this.i18n.translate('settings.unit_empty.' + row.key);
    // Some caps read 0 as "nothing" (the opposite of empty): say so when the row has that sentence.
    const zero = 'settings.unit_zero.' + row.key;
    if (Number(v) === 0 && this.i18n.translate(zero) !== zero) return this.i18n.translate(zero);
    return this.i18n.translate(token, { n: String(v) });
  }

  private scrollToFocus(): void {
    const key = this.focusKey();
    if (!key || typeof document === 'undefined') return;
    setTimeout(() => document.getElementById(key)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  }

  keyLabel(key: string): string {
    return this.label('settings.key.' + key, key);
  }

  private label(token: string, raw: string): string {
    const translated = this.i18n.translate(token);
    return translated === token ? humanise(raw) : translated;
  }

  // ------------------------------------------------------------ reading

  /** The edited value when the admin touched it, otherwise what the server has. */
  valueOf(row: PlatformSetting): unknown {
    const edits = this.edits();
    return row.key in edits ? edits[row.key] : row.value;
  }

  boolValue(row: PlatformSetting): boolean {
    return this.valueOf(row) === true;
  }

  /**
   * `null` is an empty box and `0` is a typed zero — they mean opposite things,
   * so the empty string is only ever produced for null.
   */
  tokensValue(row: PlatformSetting): string {
    const v = this.valueOf(row);
    return v === null || v === undefined ? '' : String(v);
  }

  textValue(row: PlatformSetting): string {
    const v = this.valueOf(row);
    return v === null || v === undefined ? '' : String(v);
  }

  /** What to draw: a row's `format` is more specific than its `type`. */
  controlOf(row: PlatformSetting): string {
    return row.format === 'email_list' ? 'email_list' : row.type;
  }

  /** Which of the three token states this row is in, for the helper line. */
  tokensState(row: PlatformSetting): 'uncapped' | 'none' | 'capped' {
    const v = this.valueOf(row);
    if (v === null || v === undefined || v === '') return 'uncapped';
    return Number(v) === 0 ? 'none' : 'capped';
  }

  approxAnswers(row: PlatformSetting): number {
    return Math.max(1, Math.round(Number(this.valueOf(row)) / TOKENS_PER_ANSWER));
  }

  isDirty(row: PlatformSetting): boolean {
    return row.key in this.edits();
  }

  // ------------------------------------------------------------ writing

  private setValue(row: PlatformSetting, value: unknown): void {
    this.edits.update(e => {
      const next = { ...e };
      // Editing back to the stored value is not a change, so it stops being one.
      if (value === row.value) delete next[row.key];
      else next[row.key] = value;
      return next;
    });
    this.errors.update(e => { const n = { ...e }; delete n[row.key]; return n; });
  }

  setBool(row: PlatformSetting, checked: boolean): void {
    this.setValue(row, checked);
  }

  /**
   * An empty box is `null`, never `0`: "no cap" and "no free AI at all" are
   * opposite instructions and the server reads them that way.
   */
  setTokens(row: PlatformSetting, raw: string): void {
    const trimmed = raw.trim();
    this.setValue(row, trimmed === '' ? null : Number(trimmed));
  }

  setText(row: PlatformSetting, raw: string): void {
    this.setValue(row, raw === '' ? null : raw);
  }

  /**
   * Text, never an array: PATCH refuses one as an unknown setting. Empty goes
   * back to the addresses set on the server, so it is null rather than ''.
   */
  setEmailList(row: PlatformSetting, raw: string): void {
    const trimmed = raw.trim();
    this.setValue(row, trimmed === '' ? null : trimmed);
  }

  /** '' | 'true' | 'false', matching the three options in the select. */
  optionalBoolValue(row: PlatformSetting): string {
    const v = this.valueOf(row);
    return v === true ? 'true' : v === false ? 'false' : '';
  }

  /**
   * Empty is not "no". Empty leaves the decision to `min_supported_build`;
   * `false` is an emergency switch that unblocks everybody, including builds
   * below the minimum. They were both reachable by typing into a text box.
   */
  setOptionalBool(row: PlatformSetting, raw: string): void {
    this.setValue(row, raw === 'true' ? true : raw === 'false' ? false : null);
  }

  /** A versionCode is a number; the text box was sending the typed string. */
  setBuild(row: PlatformSetting, raw: string): void {
    const trimmed = raw.trim();
    this.setValue(row, trimmed === '' ? null : Number(trimmed));
  }

  reset(): void {
    this.edits.set({});
    this.errors.set({});
    this.formError.set(null);
  }

  async save(): Promise<void> {
    const changes = this.edits();
    if (!Object.keys(changes).length) return;

    // A schedule the server would ignore whole is not saved: fix it or empty it.
    const sched = this.rows().find(r => r.key === SCHEDULE_KEY && r.key in changes);
    const problem = sched ? this.scheduleProblem(sched) : null;
    if (sched && problem) {
      this.errors.set({ [sched.key]: this.i18n.translate(problem) });
      this.formError.set('settings.fix_errors');
      return;
    }

    // Turning the master AI switch off silences every assistant on the
    // platform, so it is confirmed rather than saved on a single click.
    if (changes['ai.enabled'] === false) {
      const ok = await this.dialog.confirm({
        title: 'settings.confirm_ai_off_title',
        text: 'settings.confirm_ai_off_text',
        confirmText: 'settings.confirm_ai_off_confirm',
        danger: true
      });
      if (!ok) return;
    }

    this.saving.set(true);
    this.formError.set(null);
    this.errors.set({});
    this.svc.patch(changes).subscribe({
      next: rows => {
        this.saving.set(false);
        this.rows.set(rows);
        this.edits.set({});
        this.dialog.toast('success', 'settings.saved');
      },
      error: (err: HttpErrorResponse) => {
        this.saving.set(false);
        const bag = err.error?.errors as Record<string, string[] | string> | undefined;
        if (err.status === 422 && bag) {
          this.errors.set(Object.fromEntries(
            Object.entries(bag).map(([k, v]) => [k, Array.isArray(v) ? v[0] : String(v)])));
          // Nothing was saved, not even the valid keys — the edits are kept so
          // the admin can correct one field rather than retype everything.
          this.formError.set('settings.fix_errors');
        } else {
          this.formError.set(err.error?.message ?? 'settings.save_failed');
        }
      }
    });
  }
}
