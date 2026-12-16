import { Component, computed, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HD_POLICY_KEYS, HdPolicyKey, HdPolicyValues, HdResponsePolicy, hdFieldErrors } from '../../../../../core/services/hayai-doctors.service';
import { HdPage, intOrNull } from '../hd-shared';

/**
 * Part B: how fast doctors must reply in one specialty, and who is alerted
 * when they do not. Minutes, 1–10080, in an order the server also checks.
 * The whole timeline runs only while an active `doctor_no_reply` rule exists.
 */
@Component({
  selector: 'app-hd-policy',
  standalone: true,
  imports: [CommonModule, TPipe],
  template: `
    @if (loading()) {
      <div class="section table-hint">{{ 'common.loading' | t }}</div>
    } @else if (failed() || !data()) {
      <div class="section table-hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></div>
    } @else {
      <div class="section" data-panel="policy">
        @if (ruleState() === 'none') {
          <div class="notice warn" data-warn="no-rule" style="margin-bottom:14px">{{ 'hd.pol.no_rule' | t }}</div>
        }
        <div class="section-head">
          <div>
            <h3>{{ 'hd.sp.tab.timeline' | t }}
              <span class="pill" [ngClass]="data()!.customised ? 'pill-planned' : 'pill-off'" data-customised>{{ (data()!.customised ? 'hd.pol.customised' : 'hd.pol.default') | t }}</span>
            </h3>
            <span class="hint">{{ 'hd.pol.hint' | t }}</span>
          </div>
          @if (canManage() && data()!.customised) { <button class="btn-secondary btn-sm" data-act="reset-policy" [disabled]="saving()" (click)="resetAll()">{{ 'hd.pol.reset' | t }}</button> }
        </div>
        <div class="pol-grid">
          @for (k of keys; track k) {
            <div class="form-group">
              <label>{{ 'hd.pol.' + k | t }}</label>
              <div style="display:flex;align-items:center;gap:8px">
                <input type="number" min="1" max="10080" dir="ltr" [attr.data-f]="k" [readonly]="!canManage()" [value]="form()[k]" (input)="set(k, $any($event.target).value)" />
                <span class="hint">{{ 'hd.pol.minutes' | t }} · {{ preview(k) }}</span>
              </div>
              <span class="hint">{{ 'hd.pol.' + k + '_hint' | t }} · {{ 'hd.pol.default_is' | t : { v: data()!.defaults[k] } }}</span>
              @if (errors()[k]; as e) { <span class="field-error">{{ e | t }}</span> }
            </div>
          }
        </div>
        <div class="notice info" style="margin-top:16px">{{ 'hd.pol.counting' | t }}</div>
      </div>
      @if (canManage() && dirty()) {
        <div class="save-bar" style="position:sticky;bottom:0;display:flex;gap:10px;align-items:center;padding:12px 20px;background:#EFF6FF;border-top:1px solid #DBEAFE">
          <span>{{ 'hd.unsaved' | t }}</span>
          <span style="flex:1"></span>
          <button class="btn-secondary" (click)="discard()">{{ 'hd.discard' | t }}</button>
          <button class="btn-primary" data-act="save-policy" [disabled]="saving()" (click)="save()">{{ (saving() ? 'common.saving' : 'common.save') | t }}</button>
        </div>
      }
    }
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdPolicyPanel extends HdPage {
  readonly specialtyId = input.required<number>();
  readonly keys = HD_POLICY_KEYS;

  loading = signal(true);
  failed = signal(false);
  data = signal<HdResponsePolicy | null>(null);
  form = signal<Record<HdPolicyKey, string>>({} as Record<HdPolicyKey, string>);
  errors = signal<Record<string, string>>({});
  saving = signal(false);
  /** Whether an active `doctor_no_reply` rule covers this specialty; `unknown` hides the warning. */
  ruleState = signal<'yes' | 'none' | 'unknown'>('unknown');

  readonly changes = computed<Partial<HdPolicyValues>>(() => {
    const d = this.data();
    if (!d) return {};
    const out: Partial<HdPolicyValues> = {};
    for (const k of HD_POLICY_KEYS) {
      const n = intOrNull(this.form()[k]);
      if (n !== d.policy[k]) out[k] = n as number;
    }
    return out;
  });
  readonly dirty = computed(() => Object.keys(this.changes()).length > 0);

  ngOnInit(): void {
    this.load();
    this.svc.rules({ event: 'doctor_no_reply', is_active: 1, per_page: 100 }).subscribe({
      next: r => {
        const id = this.specialtyId();
        const hit = r.items.some(x => x.is_active && x.event === 'doctor_no_reply' && (x.care_specialty_id === null || x.care_specialty_id === id));
        this.ruleState.set(hit ? 'yes' : 'none');
      },
      error: () => this.ruleState.set('unknown')
    });
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.responsePolicy(this.specialtyId()).subscribe({
      next: d => this.adopt(d),
      error: () => { this.failed.set(true); this.loading.set(false); }
    });
  }

  private adopt(d: HdResponsePolicy): void {
    this.data.set(d);
    const f = {} as Record<HdPolicyKey, string>;
    for (const k of HD_POLICY_KEYS) f[k] = String(d.policy[k] ?? '');
    this.form.set(f);
    this.errors.set({});
    this.loading.set(false);
  }

  set(k: HdPolicyKey, v: string): void {
    if (!this.canManage()) return;
    this.form.update(f => ({ ...f, [k]: v }));
  }

  preview(k: HdPolicyKey): string {
    const n = intOrNull(this.form()[k]);
    return n === null || isNaN(n) ? '—' : this.mins(n);
  }

  discard(): void { const d = this.data(); if (d) this.adopt(d); }

  save(): void {
    if (this.saving() || !this.dirty()) return;
    const errs = validate(this.form());
    this.errors.set(errs);
    if (Object.keys(errs).length) return;
    this.saving.set(true);
    this.svc.updateResponsePolicy(this.specialtyId(), this.changes()).subscribe({
      next: d => { this.saving.set(false); this.adopt(d); this.dialog.toast('success', 'hd.saved'); },
      error: e => {
        this.saving.set(false);
        const fe = hdFieldErrors(e);
        if (fe) { this.errors.set(fe); return; }
        this.fail(e);
      }
    });
  }

  async resetAll(): Promise<void> {
    const ok = await this.dialog.confirm({ title: 'hd.pol.reset_title', text: 'hd.pol.reset_text', confirmText: 'common.reset' });
    if (!ok) return;
    this.saving.set(true);
    this.svc.resetResponsePolicy(this.specialtyId()).subscribe({
      next: d => { this.saving.set(false); this.adopt(d); this.dialog.toast('success', 'hd.saved'); },
      error: e => { this.saving.set(false); this.fail(e); }
    });
  }
}

/** The contract's order rules, checked on the whole form (saved values plus the change). */
function validate(f: Record<HdPolicyKey, string>): Record<string, string> {
  const e: Record<string, string> = {};
  const v = {} as Record<HdPolicyKey, number>;
  for (const k of HD_POLICY_KEYS) {
    const n = intOrNull(f[k]);
    if (n === null || isNaN(n) || n < 1 || n > 10080) e[k] = 'hd.pol.err.range';
    else v[k] = n;
  }
  if (Object.keys(e).length) return e;
  if (v.doctor_reminder_2 < v.doctor_reminder_1) e['doctor_reminder_2'] = 'hd.pol.err.reminder_2';
  if (v.expected_available_max < v.expected_available_min) e['expected_available_max'] = 'hd.pol.err.available_max';
  if (v.team_leader < v.expected_available_max || v.team_leader < v.doctor_reminder_2) e['team_leader'] = 'hd.pol.err.team_leader';
  if (v.coordinator < v.team_leader) e['coordinator'] = 'hd.pol.err.coordinator';
  return e;
}
