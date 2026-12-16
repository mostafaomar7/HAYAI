import { Component, computed, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HdMedicalField, HdMedicalUpdates, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { HdPage, LETTER_KEY, fieldErr, intOrNull, sameJson } from '../hd-shared';

interface FRow { key: string; label_en: string; label_ar: string; required: boolean; max_length: string; }

/**
 * Part G: the headings of the short structured note a doctor writes to the
 * patient. The dashboard sets the headings only; it never reads the notes.
 * The whole list is sent; `null` goes back to the defaults.
 */
@Component({
  selector: 'app-hd-medical-updates',
  standalone: true,
  imports: [CommonModule, TPipe],
  template: `
    @if (loading()) {
      <div class="section table-hint">{{ 'common.loading' | t }}</div>
    } @else if (failed() || !data()) {
      <div class="section table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></div>
    } @else {
      <fieldset [disabled]="!canManage()" style="border:0;padding:0;margin:0" data-panel="medical-updates">
        <div class="section">
          <div class="section-head">
            <div>
              <h3>{{ 'hd.mu.title' | t }}
                <span class="pill" [ngClass]="data()!.customised ? 'pill-planned' : 'pill-off'" data-customised>{{ (data()!.customised ? 'hd.pol.customised' : 'hd.pol.default') | t }}</span>
              </h3>
              <span class="hint">{{ 'hd.mu.hint' | t : { n: data()!.limits.max_fields } }}</span>
            </div>
            <div class="action-bar">
              @if (canManage() && data()!.customised) { <button type="button" class="btn-secondary btn-sm" data-act="reset-mu" [disabled]="saving()" (click)="reset()">{{ 'hd.pol.reset' | t }}</button> }
              @if (canManage() && rows().length < data()!.limits.max_fields) { <button type="button" class="btn-secondary btn-sm" data-act="add-mu" (click)="add()">{{ 'common.add' | t }}</button> }
            </div>
          </div>
          <div class="metadata-note" style="margin-bottom:12px">{{ 'hd.mu.privacy' | t }}</div>
          @if (rows().length) {
            <div class="row-edit mu-row param-head hint">
              <span></span><span>{{ 'hd.key' | t }}</span><span>{{ 'hd.as.label_en' | t }}</span><span>{{ 'hd.as.label_ar' | t }}</span><span>{{ 'hd.mu.max' | t }}</span><span>{{ 'hd.ps.required' | t }}</span><span></span>
            </div>
          }
          @for (r of rows(); track $index; let i = $index) {
            <div class="row-edit mu-row" [attr.data-mu]="i">
              <span class="move">
                <button type="button" class="icon-btn" data-act="up" [disabled]="i === 0" (click)="move(i, -1)">↑</button>
                <button type="button" class="icon-btn" data-act="down" [disabled]="i === rows().length - 1" (click)="move(i, 1)">↓</button>
              </span>
              <input type="text" dir="ltr" class="mono-key" maxlength="40" [value]="r.key" (input)="set(i, 'key', $any($event.target).value)" />
              <input type="text" dir="ltr" maxlength="80" [value]="r.label_en" (input)="set(i, 'label_en', $any($event.target).value)" />
              <input type="text" dir="rtl" maxlength="80" [value]="r.label_ar" (input)="set(i, 'label_ar', $any($event.target).value)" />
              <input type="number" min="1" [attr.max]="data()!.limits.field_max" dir="ltr" placeholder="2000" [value]="r.max_length" (input)="set(i, 'max_length', $any($event.target).value)" />
              <label class="switch"><input type="checkbox" data-f="required" [checked]="r.required" (change)="setRequired(i, $any($event.target).checked)" /></label>
              @if (canManage()) { <button type="button" class="link-btn danger" [disabled]="rows().length <= 1" (click)="remove(i)">×</button> }
            </div>
            @if (err('fields.' + i); as e) { <span class="field-error">{{ e | t }}</span> }
          }
          @if (errors()['fields']; as e) { <span class="field-error">{{ e | t }}</span> }
          <span class="hint block">{{ 'hd.mu.keep_labels' | t }}</span>
        </div>
      </fieldset>
      @if (canManage() && dirty()) {
        <div class="save-bar sticky-save">
          <span>{{ 'hd.unsaved' | t }}</span>
          <span style="flex:1"></span>
          <button class="btn-secondary" (click)="discard()">{{ 'hd.discard' | t }}</button>
          <button class="btn-primary" data-act="save-mu" [disabled]="saving()" (click)="save()">{{ (saving() ? 'common.saving' : 'common.save') | t }}</button>
        </div>
      }
    }
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdMedicalUpdatesPanel extends HdPage {
  readonly specialtyId = input.required<number>();

  loading = signal(true);
  failed = signal(false);
  saving = signal(false);
  data = signal<HdMedicalUpdates | null>(null);
  rows = signal<FRow[]>([]);
  errors = signal<Record<string, string>>({});

  readonly dirty = computed(() => {
    const d = this.data();
    return !!d && !sameJson(toFields(this.rows()), toFields(toRows(d.fields)));
  });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.medicalUpdates(this.specialtyId()).subscribe({
      next: d => this.adopt(d),
      error: () => { this.failed.set(true); this.loading.set(false); }
    });
  }

  private adopt(d: HdMedicalUpdates): void {
    this.data.set(d);
    this.rows.set(toRows(d.fields));
    this.errors.set({});
    this.loading.set(false);
  }

  discard(): void { const d = this.data(); if (d) this.adopt(d); }
  err(key: string): string | null { return fieldErr(this.errors(), key); }

  private edit(mut: (rows: FRow[]) => void): void {
    if (!this.canManage()) return;
    const next: FRow[] = JSON.parse(JSON.stringify(this.rows()));
    mut(next);
    this.rows.set(next);
  }
  add(): void { this.edit(r => r.push({ key: '', label_en: '', label_ar: '', required: false, max_length: '' })); }
  remove(i: number): void { this.edit(r => r.splice(i, 1)); }
  move(i: number, by: number): void { this.edit(r => { const [x] = r.splice(i, 1); r.splice(i + by, 0, x); }); }
  set(i: number, k: 'key' | 'label_en' | 'label_ar' | 'max_length', v: string): void { this.edit(r => { r[i][k] = v; }); }
  setRequired(i: number, v: boolean): void { this.edit(r => { r[i].required = v; }); }

  save(): void {
    const d = this.data();
    if (!d || this.saving() || !this.dirty()) return;
    const errs = validate(this.rows(), d.limits.field_max);
    this.errors.set(errs);
    if (Object.keys(errs).length) return;
    this.send(toFields(this.rows()));
  }

  async reset(): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.mu.reset_title', text: 'hd.mu.reset_text', confirmText: 'common.reset' });
    if (ok) this.send(null);
  }

  private send(fields: HdMedicalField[] | null): void {
    this.saving.set(true);
    this.svc.updateMedicalUpdates(this.specialtyId(), fields).subscribe({
      next: d => { this.saving.set(false); this.adopt(d); this.dialog.toast('success', 'hd.saved'); },
      error: e => {
        this.saving.set(false);
        const fe = hdFieldErrors(e);
        if (fe) { this.errors.set(fe); return; }
        this.fail(e);
      }
    });
  }
}

function toRows(fields: HdMedicalField[]): FRow[] {
  return (fields ?? []).map(f => ({ key: f.key, label_en: f.label_en ?? '', label_ar: f.label_ar ?? '', required: !!f.required, max_length: f.max_length ? String(f.max_length) : '' }));
}

function toFields(rows: FRow[]): HdMedicalField[] {
  return rows.map(r => {
    const out: HdMedicalField = { key: r.key.trim(), label_en: r.label_en.trim(), label_ar: r.label_ar.trim(), required: r.required };
    const n = intOrNull(r.max_length);
    if (n) out.max_length = n;
    return out;
  });
}

function validate(rows: FRow[], max: number): Record<string, string> {
  const e: Record<string, string> = {};
  if (!rows.length) e['fields'] = 'hd.mu.err.one';
  const seen = new Set<string>();
  rows.forEach((r, i) => {
    const k = r.key.trim();
    if (!LETTER_KEY.test(k) || k.length > 40) e[`fields.${i}`] = 'hd.err.letter_key';
    else if (seen.has(k)) e[`fields.${i}`] = 'hd.err.duplicate_key';
    else if (!r.label_en.trim() || !r.label_ar.trim()) e[`fields.${i}`] = 'hd.as.err.choice_labels';
    else {
      const n = intOrNull(r.max_length);
      if (n !== null && (isNaN(n) || n < 1 || n > max)) e[`fields.${i}`] = 'hd.mu.err.max';
    }
    seen.add(k);
  });
  return e;
}
