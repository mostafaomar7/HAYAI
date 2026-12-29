import { Component, effect, input, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HdLeadPhysician, hdErrorCode } from '../../../../../core/services/hayai-doctors.service';
import { HdPage } from '../hd-shared';

/**
 * P3 H: the patient's lead physician and care team (names, specialties,
 * statuses only). Normally the patient chooses the lead; HAYAI may set or
 * clear it, and the patient is told and can change it afterwards.
 */
@Component({
  selector: 'app-hd-lead-physician',
  standalone: true,
  imports: [CommonModule, TPipe],
  template: `
    <div class="lead-card" data-card="lead-physician">
      <div class="preview-head"><strong>{{ 'hd.lp.title' | t }}</strong> <span class="mono-key">{{ 'hd.lp.patient' | t : { id: patientId() } }}</span></div>
      @if (loading()) { <p class="hint">{{ 'common.loading' | t }}</p> }
      @else if (failed()) { <p class="hint">{{ 'hd.load_failed' | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></p> }
      @else if (data(); as d) {
        @if (d.lead; as l) {
          <p data-lead>
            <b>{{ l.doctor.name }}</b> · {{ l.specialty?.name ? specNameByKey(l.specialty!) : '' }}
            <span class="sub">{{ setByName(l.set_by, l.set_by_label) }} · {{ 'hd.lp.since' | t }} <bdi dir="ltr">{{ when(l.since) }}</bdi></span>
          </p>
        } @else { <p class="hint" data-lead-none>{{ 'hd.lp.none' | t }}</p> }

        <table class="data-table" style="margin-top:6px">
          <tbody>
            @for (m of d.team; track m.care_request_id) {
              <tr [attr.data-team]="m.care_request_id">
                <td>{{ m.doctor.name }}<span class="sub">{{ m.specialty?.name ? specNameByKey(m.specialty!) : '' }} · #{{ m.care_request_id }}</span></td>
                <td><span class="pill" [ngClass]="m.is_lead ? 'pill-approved' : 'pill-off'" data-role>{{ roleName(m.role, m.role_label) }}</span></td>
                <td class="nowrap"><span class="sub">{{ m.status_label || m.status }}</span></td>
              </tr>
            } @empty { <tr><td class="table-hint">{{ 'hd.lp.no_team' | t }}</td></tr> }
          </tbody>
        </table>

        @if (canManage() && d.team.length) {
          <div class="form-group" style="margin-top:10px">
            <label>{{ 'hd.lp.set' | t }}</label>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <select data-f="lead_request" (change)="choice.set($any($event.target).value)">
                <option value="">—</option>
                @for (m of d.team; track m.care_request_id) { <option [value]="m.care_request_id" [selected]="choice() === '' + m.care_request_id">{{ m.doctor.name }} · #{{ m.care_request_id }}</option> }
              </select>
              <button class="btn-primary" data-act="set-lead" [disabled]="!choice() || saving()" (click)="save(+choice())">{{ 'hd.lp.make_lead' | t }}</button>
              @if (d.lead) { <button class="btn-secondary" data-act="clear-lead" [disabled]="saving()" (click)="save(null)">{{ 'hd.lp.clear' | t }}</button> }
            </div>
            <span class="hint">{{ 'hd.lp.hint' | t }}</span>
          </div>
        }
      }
    </div>
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdLeadPhysicianCard extends HdPage {
  readonly patientId = input.required<number>();

  loading = signal(true);
  failed = signal(false);
  saving = signal(false);
  data = signal<HdLeadPhysician | null>(null);
  choice = signal('');

  constructor() {
    super();
    this.loadSpecs();
    effect(() => { this.patientId(); untracked(() => this.load()); });
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.leadPhysician(this.patientId()).subscribe({
      next: d => { this.data.set(d); this.choice.set(''); this.loading.set(false); },
      error: () => { this.data.set(null); this.failed.set(true); this.loading.set(false); }
    });
  }

  async save(requestId: number | null): Promise<void> {
    if (this.saving()) return;
    if (requestId === null) {
      const ok = await this.dialog.confirm({ title: 'hd.lp.clear_title', text: 'hd.lp.clear_text', confirmText: 'hd.lp.clear', danger: true });
      if (!ok) return;
    }
    this.saving.set(true);
    this.svc.setLeadPhysician(this.patientId(), requestId).subscribe({
      next: d => { this.saving.set(false); this.data.set(d); this.choice.set(''); this.dialog.toast('success', requestId === null ? 'hd.lp.done.cleared' : 'hd.lp.done.set'); },
      error: async e => {
        this.saving.set(false);
        await this.fail(e);
        if (hdErrorCode(e) === 'LEAD_CONFLICT' || hdErrorCode(e) === 'LEAD_NOT_CURRENT_DOCTOR') this.load();
      }
    });
  }

  private tr(prefix: string, key: string | null | undefined, apiLabel?: string | null): string {
    if (!key) return '—';
    const k = prefix + key;
    const t = this.i18n.translate(k);
    return t === k ? (apiLabel || key) : t;
  }
  roleName(k: string, l?: string): string { return this.tr('hd.lp.role.', k, l); }
  setByName(k: string, l?: string): string { return this.tr('hd.lp.set_by.', k, l); }
}
