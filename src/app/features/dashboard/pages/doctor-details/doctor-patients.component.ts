import { Component, OnInit, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { DoctorPatientRow, DoctorProfileService } from '../../../../core/services/doctor-profile.service';
import { TPipe } from '../../../../core/i18n/t.pipe';
import { PaginationComponent } from '../../../../shared/ui/pagination.component/pagination.component';
import { CairoDatePipe } from '../../../../shared/utils/cairo-time.util';
import { debounce } from '../../../../shared/utils/debounce.util';

/** The accounts that sent this doctor a request, most recent first. */
@Component({
  selector: 'app-doctor-patients',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent, CairoDatePipe],
  styleUrls: ['../../../../shared/ui/dash-kit.css', './doctor-details.css'],
  template: `
    <div class="card">
      <div class="filters">
        <input type="search" [placeholder]="'doctor_page.pat.search' | t" [value]="search()" (input)="onSearch($any($event.target).value)" />
      </div>
      <div class="table-responsive">
        <table class="data-table">
          <thead>
            <tr>
              <th>{{ 'doctor_page.pat.patient' | t }}</th>
              <th>{{ 'doctor_page.pat.contact' | t }}</th>
              <th>{{ 'doctor_page.pat.requests' | t }}</th>
              <th>{{ 'doctor_page.pat.last_request' | t }}</th>
              <th>{{ 'doctor_page.pat.next_booking' | t }}</th>
            </tr>
          </thead>
          <tbody>
            @if (loading()) {
              <tr><td colspan="5" class="table-hint">{{ 'common.loading' | t }}</td></tr>
            } @else if (failed()) {
              <tr><td colspan="5" class="table-hint">{{ 'doctor_page.load_failed' | t }}</td></tr>
            } @else if (!rows().length) {
              <tr><td colspan="5" class="table-hint">{{ 'doctor_page.pat.none' | t }}</td></tr>
            } @else {
              @for (p of rows(); track p.patient_id) {
                <tr [class.clickable]="!!p.user" (click)="open(p)">
                  <td>
                    @if (p.user) {
                      <strong>{{ p.user.name || '—' }}</strong>
                      @if (p.user.gender) { <span class="sub-line">{{ ('notif.send.gender.' + p.user.gender) | t }}</span> }
                    } @else {
                      <span class="text-gray">{{ 'doctor_page.pat.deleted' | t }}</span>
                    }
                  </td>
                  <td>
                    @if (p.user?.phone) { <span dir="ltr">{{ p.user?.country_code }} {{ p.user?.phone }}</span> }
                    @if (p.user?.email) { <span class="sub-line" dir="ltr">{{ p.user?.email }}</span> }
                  </td>
                  <td>{{ p.requests_count }}</td>
                  <td class="nowrap text-gray">{{ p.last_request_at | cairoDate }}</td>
                  <td class="nowrap">
                    @if (p.next_booking_at) { <strong>{{ p.next_booking_at | cairoDate }}</strong> } @else { <span class="text-gray">—</span> }
                  </td>
                </tr>
              }
            }
          </tbody>
        </table>
      </div>
      <app-pagination [page]="page()" [total]="total()" [perPage]="perPage" (pageChange)="goTo($event)" />
    </div>
  `
})
export class DoctorPatientsComponent implements OnInit {
  private svc = inject(DoctorProfileService);
  private router = inject(Router);

  doctorId = input.required<number>();

  readonly perPage = 20;
  rows = signal<DoctorPatientRow[]>([]);
  total = signal(0);
  page = signal(1);
  loading = signal(true);
  failed = signal(false);
  search = signal('');

  ngOnInit() { this.load(); }

  load() {
    this.loading.set(true);
    this.svc.patients(this.doctorId(), {
      page: this.page(),
      per_page: this.perPage,
      search: this.search().trim() || undefined
    }).subscribe({
      next: r => {
        this.rows.set(r.items);
        this.total.set(r.pagination.total);
        this.loading.set(false);
        this.failed.set(false);
      },
      error: () => { this.loading.set(false); this.failed.set(true); }
    });
  }

  goTo(p: number) { this.page.set(p); this.load(); }

  onSearch = debounce((value: string) => {
    this.search.set(value);
    this.page.set(1);
    this.load();
  });

  open(p: DoctorPatientRow) {
    if (p.user) this.router.navigate(['/dashboard/users', p.user.id, 'activity']);
  }
}
