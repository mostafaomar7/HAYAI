import { Component, computed, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HD_RATING_KINDS, HdRatingConfig, HdRatingConfigValues, HdRatingReason, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { HdPage, LETTER_KEY, fieldErr, intOrNull, sameJson } from '../hd-shared';

interface RForm {
  enabled: boolean;
  after_follow_up: boolean;
  follow_up_kinds: string[];
  on_close: boolean;
  close_kinds: string[];
  valid_days: string;
  reasons: Record<string, { key: string; label_en: string; label_ar: string; tone: string }[]>;
}

/**
 * Part F: when patients are asked to rate, what they rate, and the quick
 * chips they can tap. Chips are about the experience, never clinical
 * content. Only the keys that changed are sent; a kind's chips are sent as
 * a whole list that replaces the old one.
 */
@Component({
  selector: 'app-hd-rating-settings',
  standalone: true,
  imports: [CommonModule, TPipe],
  template: `
    @if (loading()) {
      <div class="section table-hint">{{ 'common.loading' | t }}</div>
    } @else if (failed() || !data() || !form()) {
      <div class="section table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></div>
    } @else {
      @let f = form()!;
      <fieldset [disabled]="!canManage()" style="border:0;padding:0;margin:0" data-panel="rating-settings">
        <div class="section">
          <div class="section-head">
            <div>
              <h3>{{ 'hd.rt.settings' | t }}
                <span class="pill" [ngClass]="data()!.customised ? 'pill-planned' : 'pill-off'" data-customised>{{ (data()!.customised ? 'hd.pol.customised' : 'hd.pol.default') | t }}</span>
              </h3>
              <span class="hint">{{ 'hd.rt.settings_hint' | t }}</span>
            </div>
            @if (canManage() && data()!.customised) { <button type="button" class="btn-secondary btn-sm" data-act="reset-ratings" [disabled]="saving()" (click)="reset()">{{ 'hd.pol.reset' | t }}</button> }
          </div>
          <label class="switch"><input type="checkbox" data-f="enabled" [checked]="f.enabled" (change)="setBool('enabled', $any($event.target).checked)" /> {{ 'hd.rt.enabled' | t }}</label>
          @if (f.enabled) {
            <div class="two-col" style="margin-top:14px">
              <div class="q-card">
                <label class="switch"><input type="checkbox" data-f="after_follow_up" [checked]="f.after_follow_up" (change)="setBool('after_follow_up', $any($event.target).checked)" /> {{ 'hd.rt.after_follow_up' | t }}</label>
                <span class="hint block">{{ 'hd.rt.after_follow_up_hint' | t }}</span>
                @if (f.after_follow_up) {
                  <div class="chips" style="margin-top:8px">
                    @for (k of kinds; track k) {
                      <label class="checkbox" style="margin:0 12px 0 0"><input type="checkbox" [attr.data-fu-kind]="k" [checked]="f.follow_up_kinds.includes(k)" (change)="toggleKind('follow_up_kinds', k, $any($event.target).checked)" /> {{ kindName(k) }}</label>
                    }
                  </div>
                  @if (err('follow_up_kinds'); as e) { <span class="field-error">{{ e | t }}</span> }
                }
              </div>
              <div class="q-card">
                <label class="switch"><input type="checkbox" data-f="on_close" [checked]="f.on_close" (change)="setBool('on_close', $any($event.target).checked)" /> {{ 'hd.rt.on_close' | t }}</label>
                <span class="hint block">{{ 'hd.rt.on_close_hint' | t }}</span>
                @if (f.on_close) {
                  <div class="chips" style="margin-top:8px">
                    @for (k of kinds; track k) {
                      <label class="checkbox" style="margin:0 12px 0 0"><input type="checkbox" [attr.data-close-kind]="k" [checked]="f.close_kinds.includes(k)" (change)="toggleKind('close_kinds', k, $any($event.target).checked)" /> {{ kindName(k) }}</label>
                    }
                  </div>
                  @if (err('close_kinds'); as e) { <span class="field-error">{{ e | t }}</span> }
                }
              </div>
            </div>
            <div class="form-group" style="max-width:260px;margin-top:12px">
              <label>{{ 'hd.rt.valid_days' | t }}</label>
              <input type="number" min="1" max="90" dir="ltr" data-f="valid_days" [value]="f.valid_days" (input)="setDays($any($event.target).value)" />
              @if (err('valid_days'); as e) { <span class="field-error">{{ e | t }}</span> } @else { <span class="hint">{{ 'hd.rt.valid_days_hint' | t }}</span> }
            </div>
          }
        </div>

        <div class="section">
          <h3>{{ 'hd.rt.chips' | t }}</h3>
          <div class="notice info" style="margin-bottom:12px">{{ 'hd.rt.chips_hint' | t }}</div>
          @for (k of kinds; track k) {
            <div class="q-card" [attr.data-chips]="k">
              <div class="q-head">
                <strong>{{ kindName(k) }}</strong>
                <span class="hint">{{ 'hd.tags.count' | t : { n: f.reasons[k].length, max: 12 } }}</span>
                <span class="spacer"></span>
                @if (canManage() && f.reasons[k].length < 12) { <button type="button" class="btn-secondary btn-sm" data-act="add-chip" (click)="addChip(k)">{{ 'common.add' | t }}</button> }
              </div>
              @for (c of f.reasons[k]; track $index; let i = $index) {
                <div class="row-edit chip-row" [attr.data-chip]="i">
                  <input type="text" dir="ltr" class="mono-key" maxlength="40" [placeholder]="'hd.key' | t" [value]="c.key" (input)="setChip(k, i, 'key', $any($event.target).value)" />
                  <input type="text" dir="ltr" maxlength="80" [placeholder]="'hd.as.label_en' | t" [value]="c.label_en" (input)="setChip(k, i, 'label_en', $any($event.target).value)" />
                  <input type="text" dir="rtl" maxlength="80" [placeholder]="'hd.as.label_ar' | t" [value]="c.label_ar" (input)="setChip(k, i, 'label_ar', $any($event.target).value)" />
                  <select (change)="setChip(k, i, 'tone', $any($event.target).value)">
                    <option value="positive" [selected]="c.tone === 'positive'">{{ 'hd.rt.tone.positive' | t }}</option>
                    <option value="negative" [selected]="c.tone === 'negative'">{{ 'hd.rt.tone.negative' | t }}</option>
                  </select>
                  @if (canManage()) { <button type="button" class="link-btn danger" (click)="removeChip(k, i)">×</button> }
                </div>
                @if (err('reasons.' + k + '.' + i); as e) { <span class="field-error">{{ e | t }}</span> }
              } @empty { <p class="hint">{{ 'hd.rt.no_chips' | t }}</p> }
              @if (errors()['reasons.' + k]; as e) { <span class="field-error">{{ e | t }}</span> }
            </div>
          }
        </div>
      </fieldset>
      @if (canManage() && dirty()) {
        <div class="save-bar sticky-save">
          <span>{{ 'hd.unsaved' | t }}</span>
          <span style="flex:1"></span>
          <button class="btn-secondary" (click)="discard()">{{ 'hd.discard' | t }}</button>
          <button class="btn-primary" data-act="save-ratings" [disabled]="saving()" (click)="save()">{{ (saving() ? 'common.saving' : 'common.save') | t }}</button>
        </div>
      }
    }
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdRatingSettingsPanel extends HdPage {
  readonly specialtyId = input.required<number>();
  readonly kinds = HD_RATING_KINDS as readonly string[];

  loading = signal(true);
  failed = signal(false);
  saving = signal(false);
  data = signal<HdRatingConfig | null>(null);
  form = signal<RForm | null>(null);
  errors = signal<Record<string, string>>({});

  readonly changes = computed<Partial<HdRatingConfigValues>>(() => {
    const d = this.data(); const f = this.form();
    if (!d || !f) return {};
    const now = toValues(f);
    const was = toValues(toForm(d.config));
    const out: Record<string, unknown> = {};
    for (const k of ['enabled', 'after_follow_up', 'follow_up_kinds', 'on_close', 'close_kinds', 'valid_days'] as const) {
      if (!sameJson(now[k], was[k])) out[k] = now[k];
    }
    const reasons: Record<string, HdRatingReason[]> = {};
    for (const k of this.kinds) if (!sameJson(now.reasons[k], was.reasons[k])) reasons[k] = now.reasons[k];
    if (Object.keys(reasons).length) out['reasons'] = reasons;
    return out as Partial<HdRatingConfigValues>;
  });
  readonly dirty = computed(() => Object.keys(this.changes()).length > 0);

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.ratingConfig(this.specialtyId()).subscribe({
      next: d => this.adopt(d),
      error: () => { this.failed.set(true); this.loading.set(false); }
    });
  }

  private adopt(d: HdRatingConfig): void {
    this.data.set(d);
    this.form.set(toForm(d.config));
    this.errors.set({});
    this.loading.set(false);
  }

  discard(): void { const d = this.data(); if (d) this.adopt(d); }

  kindName(k: string): string {
    const key = 'hd.rt.kind.' + k;
    const t = this.i18n.translate(key);
    return t === key ? (this.data()?.kinds.find(x => x.key === k)?.label ?? k) : t;
  }

  err(key: string): string | null { return fieldErr(this.errors(), key); }

  private edit(mut: (f: RForm) => void): void {
    const f = this.form();
    if (!f || !this.canManage()) return;
    const next: RForm = JSON.parse(JSON.stringify(f));
    mut(next);
    this.form.set(next);
  }
  setBool(k: 'enabled' | 'after_follow_up' | 'on_close', v: boolean): void { this.edit(f => { f[k] = v; }); }
  setDays(v: string): void { this.edit(f => { f.valid_days = v; }); }
  toggleKind(list: 'follow_up_kinds' | 'close_kinds', k: string, on: boolean): void {
    this.edit(f => { f[list] = on ? this.kinds.filter(x => x === k || f[list].includes(x)) : f[list].filter(x => x !== k); });
  }
  addChip(kind: string): void { this.edit(f => { f.reasons[kind].push({ key: '', label_en: '', label_ar: '', tone: 'positive' }); }); }
  removeChip(kind: string, i: number): void { this.edit(f => { f.reasons[kind].splice(i, 1); }); }
  setChip(kind: string, i: number, k: 'key' | 'label_en' | 'label_ar' | 'tone', v: string): void { this.edit(f => { f.reasons[kind][i][k] = v; }); }

  save(): void {
    const f = this.form();
    if (!f || this.saving() || !this.dirty()) return;
    const errs = validate(f, this.kinds);
    this.errors.set(errs);
    if (Object.keys(errs).length) return;
    this.saving.set(true);
    this.svc.updateRatingConfig(this.specialtyId(), this.changes()).subscribe({
      next: d => { this.saving.set(false); this.adopt(d); this.dialog.toast('success', 'hd.saved'); },
      error: e => {
        this.saving.set(false);
        const fe = hdFieldErrors(e);
        if (fe) { this.errors.set(fe); return; }
        this.fail(e);
      }
    });
  }

  async reset(): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.rt.reset_title', text: 'hd.rt.reset_text', confirmText: 'common.reset' });
    if (!ok) return;
    this.saving.set(true);
    this.svc.resetRatingConfig(this.specialtyId()).subscribe({
      next: d => { this.saving.set(false); this.adopt(d); this.dialog.toast('success', 'hd.saved'); },
      error: e => { this.saving.set(false); this.fail(e); }
    });
  }
}

function toForm(c: HdRatingConfigValues): RForm {
  const reasons: RForm['reasons'] = {};
  for (const k of HD_RATING_KINDS) reasons[k] = (c.reasons?.[k] ?? []).map(r => ({ key: r.key, label_en: r.label_en ?? '', label_ar: r.label_ar ?? '', tone: r.tone ?? 'positive' }));
  return {
    enabled: !!c.enabled, after_follow_up: !!c.after_follow_up, follow_up_kinds: [...(c.follow_up_kinds ?? [])],
    on_close: !!c.on_close, close_kinds: [...(c.close_kinds ?? [])], valid_days: String(c.valid_days ?? ''), reasons
  };
}

function toValues(f: RForm): HdRatingConfigValues {
  const reasons: Record<string, HdRatingReason[]> = {};
  for (const [k, list] of Object.entries(f.reasons)) {
    reasons[k] = list.map(r => ({ key: r.key.trim(), label_en: r.label_en.trim(), label_ar: r.label_ar.trim(), tone: r.tone === 'negative' ? 'negative' : 'positive' }));
  }
  return {
    enabled: f.enabled, after_follow_up: f.after_follow_up, follow_up_kinds: [...f.follow_up_kinds],
    on_close: f.on_close, close_kinds: [...f.close_kinds], valid_days: intOrNull(f.valid_days) as number, reasons
  };
}

function validate(f: RForm, kinds: readonly string[]): Record<string, string> {
  const e: Record<string, string> = {};
  const n = intOrNull(f.valid_days);
  if (n === null || isNaN(n) || n < 1 || n > 90) e['valid_days'] = 'hd.rt.err.valid_days';
  if (f.enabled && f.after_follow_up && !f.follow_up_kinds.length) e['follow_up_kinds'] = 'hd.rt.err.kinds';
  if (f.enabled && f.on_close && !f.close_kinds.length) e['close_kinds'] = 'hd.rt.err.kinds';
  for (const k of kinds) {
    const seen = new Set<string>();
    f.reasons[k].forEach((r, i) => {
      const key = r.key.trim();
      if (!LETTER_KEY.test(key) || key.length > 40) e[`reasons.${k}.${i}`] = 'hd.err.letter_key';
      else if (seen.has(key)) e[`reasons.${k}.${i}`] = 'hd.err.duplicate_key';
      else if (!r.label_en.trim() || !r.label_ar.trim()) e[`reasons.${k}.${i}`] = 'hd.as.err.choice_labels';
      seen.add(key);
    });
  }
  return e;
}
