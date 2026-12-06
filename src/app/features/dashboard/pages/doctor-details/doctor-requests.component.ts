import { Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  DoctorProfileService,
  DoctorRequestRow,
  DoctorRequestsQuery
} from '../../../../core/services/doctor-profile.service';
import { TPipe } from '../../../../core/i18n/t.pipe';
import { PaginationComponent } from '../../../../shared/ui/pagination.component/pagination.component';
import { debounce } from '../../../../shared/utils/debounce.util';
import { DoctorRequestTableComponent } from './doctor-request-table.component';

/** The statuses the API filters on; `accepted` survives only on old rows. */
export const REQUEST_STATUSES = ['pending', 'in_progress', 'completed', 'rejected', 'cancelled'];

/**
 * Every request a patient sent this doctor, with "Upcoming bookings" as the
 * quick answer to "who booked, and when".
 */
@Component({
  selector: 'app-doctor-requests',
  standalone: true,
  imports: [CommonModule, TPipe, PaginationComponent, DoctorRequestTableComponent],
  styleUrls: ['../../../../shared/ui/dash-kit.css', './doctor-details.css'],
  template: `
    <div class="card">
      <div class="filters">
        <button type="button" class="chip-btn" [class.on]="!upcoming()" (click)="setUpcoming(false)">{{ 'doctor_page.req.all' | t }}</button>
        <button type="button" class="chip-btn" [class.on]="upcoming()" (click)="setUpcoming(true)">{{ 'doctor_page.req.upcoming' | t }}</button>

        <input type="search" [placeholder]="'doctor_page.req.search' | t" [value]="search()" (input)="onSearch($any($event.target).value)" />

        <select [value]="status()" (change)="set(status, $any($event.target).value)" [attr.aria-label]="'doctor_page.req.status' | t">
          <option value="">{{ 'doctor_page.req.any_status' | t }}</option>
          @for (s of statuses; track s) { <option [value]="s">{{ ('doctor_page.status.' + s) | t }}</option> }
        </select>

        @if (types().length) {
          <select [value]="type()" (change)="set(type, $any($event.target).value)" [attr.aria-label]="'doctor_page.req.type' | t">
            <option value="">{{ 'doctor_page.req.any_type' | t }}</option>
            @for (t of types(); track t.value) { <option [value]="t.value">{{ t.label }}</option> }
          </select>
        }

        @if (!upcoming()) {
          <label class="date-filter">{{ 'doctor_page.req.from' | t }}
            <input type="date" dir="ltr" [value]="from()" [max]="to() || null" (change)="set(from, $any($event.target).value)" />
          </label>
          <label class="date-filter">{{ 'doctor_page.req.to' | t }}
            <input type="date" dir="ltr" [value]="to()" [min]="from() || null" (change)="set(to, $any($event.target).value)" />
          </label>
          <select [value]="sort()" (change)="set(sort, $any($event.target).value)" [attr.aria-label]="'doctor_page.req.sort' | t">
            <option value="latest">{{ 'doctor_page.req.sort_latest' | t }}</option>
            <option value="oldest">{{ 'doctor_page.req.sort_oldest' | t }}</option>
            <option value="scheduled_at">{{ 'doctor_page.req.sort_booking' | t }}</option>
          </select>
        }
      </div>

      <app-doctor-request-table [rows]="rows()" [loading]="loading()" [failed]="failed()"
        [empty]="upcoming() ? 'doctor_page.req.none_upcoming' : 'doctor_page.req.none'" />

      <app-pagination [page]="page()" [total]="total()" [perPage]="perPage" (pageChange)="goTo($event)" />
    </div>
  `
})
export class DoctorRequestsComponent implements OnInit {
  private svc = inject(DoctorProfileService);

  doctorId = input.required<number>();
  /** Opened from the Overview's "upcoming" tile. */
  startUpcoming = input(false);

  readonly statuses = REQUEST_STATUSES;
  readonly perPage = 20;

  rows = signal<DoctorRequestRow[]>([]);
  total = signal(0);
  page = signal(1);
  loading = signal(true);
  failed = signal(false);

  upcoming = signal(false);
  search = signal('');
  status = signal('');
  type = signal('');
  from = signal('');
  to = signal('');
  sort = signal<'latest' | 'oldest' | 'scheduled_at'>('latest');

  /**
   * The API has no list of request types, so the filter offers the ones seen
   * so far, with the server's own labels. It grows as the admin pages.
   */
  private seenTypes = signal<Record<string, string>>({});
  types = computed(() => Object.entries(this.seenTypes()).map(([value, label]) => ({ value, label })));

  ngOnInit() {
    this.upcoming.set(this.startUpcoming());
    this.load();
  }

  load() {
    this.loading.set(true);
    const upcoming = this.upcoming();
    const q: DoctorRequestsQuery = {
      page: this.page(),
      per_page: this.perPage,
      search: this.search().trim() || undefined,
      status: this.status() || undefined,
      type: this.type() || undefined,
      ...(upcoming
        ? { upcoming: 1 as const }
        : { from: this.from() || undefined, to: this.to() || undefined, sort: this.sort() })
    };
    this.svc.requests(this.doctorId(), q).subscribe({
      next: r => {
        this.rows.set(r.items);
        this.total.set(r.pagination.total);
        this.loading.set(false);
        this.failed.set(false);
        const seen = { ...this.seenTypes() };
        let grew = false;
        for (const row of r.items) {
          if (row.type && !seen[row.type]) { seen[row.type] = row.type_label || row.type; grew = true; }
        }
        if (grew) this.seenTypes.set(seen);
      },
      error: () => { this.loading.set(false); this.failed.set(true); }
    });
  }

  goTo(p: number) { this.page.set(p); this.load(); }

  setUpcoming(on: boolean) {
    if (on === this.upcoming()) return;
    this.upcoming.set(on);
    this.page.set(1);
    this.load();
  }

  set<T>(target: { set(v: T): void }, value: T) {
    target.set(value);
    this.page.set(1);
    this.load();
  }

  onSearch = debounce((value: string) => {
    this.search.set(value);
    this.page.set(1);
    this.load();
  });
}
