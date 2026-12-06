import { Component, inject, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { DoctorRequestRow } from '../../../../core/services/doctor-profile.service';
import { TPipe } from '../../../../core/i18n/t.pipe';
import { CairoDatePipe } from '../../../../shared/utils/cairo-time.util';

/**
 * Requests a doctor received, one row each. The row opens the record page the
 * activity timeline already uses; the patient's name opens their account.
 */
@Component({
  selector: 'app-doctor-request-table',
  standalone: true,
  imports: [CommonModule, TPipe, CairoDatePipe],
  styleUrls: ['../../../../shared/ui/dash-kit.css', './doctor-details.css'],
  template: `
    <div class="table-responsive">
      <table class="data-table">
        <thead>
          <tr>
            <th>{{ 'doctor_page.req.patient' | t }}</th>
            <th>{{ 'doctor_page.req.type' | t }}</th>
            <th>{{ 'doctor_page.req.status' | t }}</th>
            <th>{{ 'doctor_page.req.booked_for' | t }}</th>
            <th>{{ 'doctor_page.req.created' | t }}</th>
            <th>{{ 'doctor_page.req.price' | t }}</th>
          </tr>
        </thead>
        <tbody>
          @if (loading()) {
            <tr><td colspan="6" class="table-hint">{{ 'common.loading' | t }}</td></tr>
          } @else if (failed()) {
            <tr><td colspan="6" class="table-hint">{{ 'doctor_page.load_failed' | t }}</td></tr>
          } @else if (!rows().length) {
            <tr><td colspan="6" class="table-hint">{{ empty() | t }}</td></tr>
          } @else {
            @for (r of rows(); track r.id) {
              <tr [class.clickable]="!!r.activity" (click)="openRecord(r)">
                <td>
                  @if (r.patient?.user_id) {
                    <button type="button" class="link-btn name-link" (click)="openUser(r, $event)">{{ r.patient?.name || '—' }}</button>
                  } @else {
                    <strong>{{ r.patient?.name || r.patient_name || '—' }}</strong>
                  }
                  @if (r.patient?.phone) { <span class="sub-line" dir="ltr">{{ r.patient?.country_code }} {{ r.patient?.phone }}</span> }
                  <!-- Typed on the request, which may be a relative: shown only when it differs. -->
                  @if (typedDiffers(r)) {
                    <span class="sub-line for-line">
                      {{ 'doctor_page.req.for' | t : { name: r.patient_name || '—' } }}
                      @if (r.phone && r.phone !== r.patient?.phone) { · <span dir="ltr">{{ r.phone }}</span> }
                    </span>
                  }
                </td>
                <td>
                  {{ r.type_label || r.type }}
                  @if (r.clinic_branch_name) { <span class="sub-line">{{ r.clinic_branch_name }}</span> }
                </td>
                <td><span class="req-status" [attr.data-status]="r.status">{{ r.status_label || r.status }}</span></td>
                <td class="nowrap">
                  @if (r.scheduled_at) { <strong>{{ r.scheduled_at | cairoDate }}</strong> } @else { <span class="text-gray">—</span> }
                </td>
                <td class="nowrap text-gray">{{ r.created_at | cairoDate }}</td>
                <td class="nowrap">
                  @if (r.pricing?.price_after != null) { {{ r.pricing?.price_after }} {{ r.pricing?.currency || '' }} }
                  @else { <span class="text-gray">—</span> }
                </td>
              </tr>
            }
          }
        </tbody>
      </table>
    </div>
  `
})
export class DoctorRequestTableComponent {
  private router = inject(Router);

  rows = input<DoctorRequestRow[]>([]);
  loading = input(false);
  failed = input(false);
  empty = input('doctor_page.req.none');

  typedDiffers(r: DoctorRequestRow): boolean {
    const typed = (r.patient_name ?? '').trim();
    const typedPhone = (r.phone ?? '').trim();
    return (!!typed && typed !== (r.patient?.name ?? '').trim())
      || (!!typedPhone && typedPhone !== (r.patient?.phone ?? '').trim());
  }

  openRecord(r: DoctorRequestRow) {
    if (r.activity) this.router.navigate(['/dashboard/activity', r.activity.type, r.activity.id]);
  }

  openUser(r: DoctorRequestRow, event: Event) {
    event.stopPropagation();
    if (r.patient?.user_id) this.router.navigate(['/dashboard/users', r.patient.user_id, 'activity']);
  }
}
